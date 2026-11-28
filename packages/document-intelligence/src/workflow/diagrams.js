import { key } from "./language.js";

const typedLabel = /^([\w-]+)\s*(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})$/u;
const namedTitle = (match) => (match[2] || match[3] || match[4]).replace(/^"|"$/gu, "");
const isGateway = (text) => /[?]$/u.test(text) || /^(?:if|when|unless)\s/iu.test(text);

/** Interpret only directed connectors the source reader actually supplied. A
 * decision is a guard on a path. A display label on its own supplies no edge. */
export function interpretDiagrams(items) {
  const chains = [], aliases = new Map(), nodes = new Map(), gates = new Map();
  const connections = [], guards = [], issues = [];
  for (const { text, cite } of items) {
    const parts = text.split(/\s*(?:-+>|[→➜⟶])\s*/u);
    if (parts.length < 2) continue;
    const members = parts.map((part, index) => {
      const branch = index > 0 && /^\|([^|]+)\|\s*(.+)$/u.exec(part);
      const token = (branch ? branch[2] : part).trim();
      const typed = typedLabel.exec(token);
      if (typed) {
        const id = cite.page + "/" + typed[1], label = namedTitle(typed);
        if (aliases.has(id) && aliases.get(id) !== label) aliases.set(id, null);
        else aliases.set(id, label);
      }
      return { token, condition: branch ? branch[1] : "" };
    });
    chains.push({ members, cite });
  }
  // Collect definitions first so an edge can reference a named node defined later.
  function endpoint(token, cite) {
    const typed = typedLabel.exec(token), id = cite.page + "/" + (typed?.[1] || token);
    const label = aliases.has(id) ? aliases.get(id) : token;
    if (!label) {
      issues.push({ message: "A diagram identifier has competing definitions. Review its endpoints.", citations: [cite], nodes: [] });
      return undefined;
    }
    const identity = cite.page + "/" + key(label);
    if (!nodes.has(identity)) nodes.set(identity, { label, gate: isGateway(label), citations: [] });
    const node = nodes.get(identity);
    if (node.citations.length < 120 && !node.citations.includes(cite)) node.citations.push(cite);
    return node;
  }
  for (const { members, cite } of chains) {
    let from = endpoint(members[0].token, cite);
    for (const member of members.slice(1)) {
      const to = endpoint(member.token, cite);
      if (from && to) {
        const connection = { from, to, condition: member.condition, citations: [cite] };
        if (!from.gate && !to.gate) connections.push(connection);
        for (const [side, node] of [["in", to], ["out", from]]) if (node.gate) {
          if (!gates.has(node)) gates.set(node, { in: [], out: [] });
          gates.get(node)[side].push(connection);
        }
      }
      from = to;
    }
  }
  for (const [gateway, paths] of gates) {
    const before = paths.in[0];
    if (!paths.out.length || paths.in.length > 1 || paths.out.some((p) => p.to.gate || !p.condition) || before?.from.gate) {
      issues.push({
        message: "Trace the branches around “" + gateway.label + "” in the diagram.",
        citations: gateway.citations.slice(0, 6),
        nodes: [...paths.in.map((p) => p.from), ...paths.out.map((p) => p.to)].filter((n) => !n.gate),
      });
      continue;
    }
    for (const after of paths.out) {
      const condition = [before?.condition, gateway.label + " — " + after.condition].filter(Boolean).join(" / ");
      const citations = [...(before?.citations || []), ...after.citations];
      if (before) connections.push({ from: before.from, to: after.to, condition, citations });
      else guards.push({ node: after.to, condition, citations });
    }
  }
  return { nodes: [...nodes.values()].filter((n) => !n.gate), connections, guards, issues };
}
