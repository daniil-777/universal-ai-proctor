interface RunOptions {signal?:AbortSignal; progress?:(value:unknown)=>void}
interface Pending {
  id:number; payload:unknown; options:RunOptions;
  resolve:(value:unknown)=>void; reject:(error:Error)=>void; abort:()=>void;
}
const canceled = () => new DOMException('Document operation canceled.', 'AbortError');

/** Only one job uses a worker at a time. Canceling a running WASM job discards that worker;
 * queued independent jobs retain their place and start on a fresh instance. */
export class WorkerLane {
  private worker?: Worker;
  private active?: Pending;
  private queue: Pending[] = [];
  private nextId = 1;
  private idle?: ReturnType<typeof setTimeout>;
  private closed = false;
  private readonly make:()=>Worker;
  private readonly idleMs:number;
  constructor(make:()=>Worker,idleMs:number) { this.make=make; this.idleMs=idleMs; }

  run<T>(payload:unknown,options:RunOptions = {}):Promise<T> {
    if (this.closed || options.signal?.aborted) return Promise.reject(canceled());
    return new Promise<T>((resolve,reject)=>{
      const item:Pending = {id:this.nextId++,payload,options,resolve:v=>resolve(v as T),reject,abort:()=>this.cancel(item)};
      options.signal?.addEventListener('abort',item.abort,{once:true});
      this.queue.push(item); this.start();
    });
  }
  private reset() { clearTimeout(this.idle); this.worker?.terminate(); this.worker=undefined; }
  private cancel(item:Pending) {
    if (item === this.active) { this.reset(); this.finish(item,canceled()); return; }
    const i=this.queue.indexOf(item);
    if (i >= 0) { this.queue.splice(i,1); item.options.signal?.removeEventListener('abort',item.abort); item.reject(canceled()); }
  }
  private finish(item:Pending,error?:Error,value?:unknown) {
    item.options.signal?.removeEventListener('abort',item.abort);
    this.active=undefined;
    if (error) item.reject(error); else item.resolve(value);
    this.start();
  }
  private start() {
    if (this.closed || this.active) return;
    clearTimeout(this.idle);
    const item=this.queue.shift();
    if (!item) { if(this.worker) this.idle=setTimeout(()=>this.reset(),this.idleMs); return; }
    this.active=item;
    try {
      const worker=this.worker ??= this.make();
      const failed=(message:string)=>{ if (this.active !== item) return; this.reset(); this.finish(item,new Error(message)); };
      worker.onerror=e=>failed(e.message || 'The document worker stopped.');
      worker.onmessageerror=()=>failed('The browser could not decode the worker response.');
      worker.onmessage=({data})=>{
        if (this.active !== item || data.id !== item.id) return;
        if (data.type === 'progress') { item.options.progress?.(data.value); return; }
        if (data.type === 'result') this.finish(item,undefined,data.value);
        else {
          const error=new Error(data.message || 'The document worker could not finish.');
          if (typeof data.name==='string') error.name=data.name;
          this.finish(item,error);
        }
      };
      worker.postMessage({id:item.id,payload:item.payload});
    } catch(error) { this.reset(); this.finish(item,error instanceof Error ? error : new Error(String(error))); }
  }
  dispose() {
    this.closed=true; this.reset();
    const pending=[...(this.active ? [this.active] : []),...this.queue]; this.active=undefined; this.queue=[];
    for (const item of pending) { item.options.signal?.removeEventListener('abort',item.abort); item.reject(canceled()); }
  }
}
