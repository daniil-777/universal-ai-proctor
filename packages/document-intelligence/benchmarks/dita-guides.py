"""Score original DITA-OT topics against authors' direct step commands using an independent XML parser.
Run with Python 3 and Node 24 on PATH: python3 benchmarks/dita-guides.py docs.zip
Pinned DITA-OT/docs revision d3d6f54ab4b7c1755a6d67bbaf1692826d59fc0d.
"""
from collections import Counter
from hashlib import sha256
from pathlib import Path
import json
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile

archive = Path(sys.argv[1])
cases, gold = {}, {}
with zipfile.ZipFile(archive) as data:
    for path in sorted(data.namelist()):
        if '/topics/' not in path or not path.endswith('.dita'):
            continue
        xml = data.read(path)
        root = ET.fromstring(xml)
        groups = root.findall('.//taskbody/steps') + root.findall('.//taskbody/steps-unordered')
        commands = [step.find('cmd') for group in groups for step in group.findall('step')]
        if commands:
            name = path.split('/topics/', 1)[1]
            cases[name] = xml.decode('utf-8-sig')
            gold[name] = [' '.join(''.join(cmd.itertext()).split()).casefold() if cmd is not None else '' for cmd in commands]
runner = """
import {processDocuments} from './src/collection.ts';
let input='';for await(const chunk of process.stdin)input+=chunk;
const out={};
for(const [name,xml] of Object.entries(JSON.parse(input))){
  const {guide}=await processDocuments([new File([xml],name)]);
  out[name]=guide.graph.stages.map(s=>s.title);
}
console.log(JSON.stringify(out));
"""
proc = subprocess.run(['node','--input-type=module','-e',runner],cwd=Path(__file__).resolve().parents[1],
                      input=json.dumps(cases),text=True,capture_output=True,check=True)
predictions = json.loads(proc.stdout)
found = total = matched = missing = complete_order = 0
for name, commands in gold.items():
    predicted = [' '.join(s.split()).casefold() for s in predictions[name]]
    total += len(commands)
    missing += commands.count('')
    found += len(predicted)
    matched += sum((Counter(filter(None,commands)) & Counter(predicted)).values())
    complete_order += predicted == [cmd for cmd in commands if cmd]
print(json.dumps(dict(source='DITA-OT documentation, original task topics',archiveSha256=sha256(archive.read_bytes()).hexdigest(),
                      documents=len(cases),authoredSteps=total,commandsWithoutLocalText=missing,extracted=found,
                      exactMatched=matched,documentsWithAllLocalCommandsInOrder=complete_order),indent=2))

