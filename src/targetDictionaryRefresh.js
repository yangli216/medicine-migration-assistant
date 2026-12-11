// A failed optional dictionary read retains the last usable copy, visibly marked.
export function mergeRefreshedDictionaryCatalog(previous, incoming) {
  const dictionaries = [...incoming.dictionaries];
  const received = new Set(dictionaries.map((item) => item.dicId));
  for (const old of previous?.dictionaries || []) {
    if (!received.has(old.dicId)) {
      dictionaries.push({
        ...old,
        refreshWarning: "本次刷新未读取成功，暂用上次字典；请修复连接后重试",
      });
    }
  }
  return { ...incoming, dictionaries };
}

// Ignore request timestamps and ordering; a changed label can change mapping meaning.
export function targetReferenceFingerprint(catalog, costs, costMappings) {
  const sorted = (items) => items.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify([
    sorted((catalog?.dictionaries || []).map((dictionary) => [
      dictionary.dicId,
      sorted(dictionary.items.map((item) => [
        String(item.key || item.cd || ""), item.text || item.na || "", item.active !== false,
      ])),
    ])),
    sorted((costs?.items || []).map((item) => [item.key, item.text, item.active !== false])),
    sorted(Object.entries(costMappings || {})),
  ]);
}
