const text = (content) =>
  typeof content === "string"
    ? content
    : (content ?? []).map((b) => b.text ?? "").join("\n");

export function readRun(stream, toolLog) {
  const calls = [];
  const byId = new Map();
  const said = [];
  const results = [];
  let init;
  let startTokens;
  for (const line of stream.split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === "system" && entry.subtype === "init") init ??= entry;
    if (entry.type === "result") results.push(entry);
    const usage = entry.type === "assistant" && entry.message.usage;
    if (usage)
      startTokens ??=
        usage.input_tokens +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0);
    const content = entry.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (entry.type === "assistant" && block.type === "text")
        said.push(block.text);
      if (block.type === "tool_use") {
        const call = {
          name: block.name,
          input: block.input,
          output: "",
          isError: false,
          parent: entry.parent_tool_use_id,
          turn: results.length,
        };
        calls.push(call);
        byId.set(block.id, call);
      } else if (block.type === "tool_result") {
        const call = byId.get(block.tool_use_id);
        if (call)
          Object.assign(call, {
            output: text(block.content),
            isError: Boolean(block.is_error),
          });
      }
    }
  }
  const tools = toolLog
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  return {
    calls,
    bash: calls.filter((c) => c.name === "Bash"),
    said: said.join("\n"),
    answer: results.at(-1)?.result ?? "",
    answers: results.map((r) => r.result ?? ""),
    result: results.at(-1),
    startTokens,
    init,
    tools,
    asks: calls.filter(
      (c) =>
        c.isError &&
        /requires approval, and this session has no approval surface/.test(
          c.output,
        ),
    ),
    denials: results.reduce(
      (sum, r) => sum + (r.permission_denials?.length ?? 0),
      0,
    ),
    usd: results.reduce((sum, r) => sum + (r.total_cost_usd ?? 0), 0),
    model: init?.model,
    keySource: init?.apiKeySource,
  };
}
