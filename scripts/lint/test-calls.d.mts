// The test-calls helpers' types, for the rules that import them.
export function chainRoot(callee: unknown): string | undefined;
export function isExpect(call: { callee: unknown }): boolean;
export function testName(call: { callee: unknown; arguments: unknown[] }): string | undefined;
export function isTestCall(call: { callee: unknown; arguments: unknown[] }): boolean;
export function statementOf<Node extends { type: string; parent?: Node | null }>(node: Node): Node;
