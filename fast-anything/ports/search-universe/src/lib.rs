use napi::bindgen_prelude::*;
use napi_derive::napi;
use serde_json::Value;
use std::sync::OnceLock;

fn norm(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut last_space = true;
    for ch in s.to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            last_space = false;
        } else if !last_space {
            out.push(' ');
            last_space = true;
        }
    }
    if out.ends_with(' ') { out.pop(); }
    out
}

struct Entry {
    value: Value,
    symbol_raw: String,
    category: String,
    symbol: String,
    name: String,
    aliases: Vec<String>,
    haystack: String,
}

fn index() -> &'static Vec<Entry> {
    static INDEX: OnceLock<Vec<Entry>> = OnceLock::new();
    INDEX.get_or_init(|| {
        let data: Vec<Value> = serde_json::from_str(include_str!("universe.json")).unwrap();
        data.into_iter().map(|value| {
            let get = |k: &str| value.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let symbol_raw = get("symbol");
            let symbol = norm(&symbol_raw);
            let name = norm(&get("name"));
            let aliases: Vec<String> = value.get("aliases").and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|v| v.as_str().map(norm)).collect())
                .unwrap_or_default();
            let tags: Vec<String> = value.get("tags").and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|v| v.as_str().map(norm)).collect())
                .unwrap_or_default();
            let mut parts = vec![symbol.clone(), name.clone()];
            parts.extend(aliases.iter().cloned());
            parts.extend(tags);
            Entry { category: get("category"), symbol_raw, symbol, name, aliases, haystack: parts.join(" "), value }
        }).collect()
    })
}

#[napi(js_name = "searchUniverse", catch_unwind)]
pub fn search_universe(q: Option<Value>, category: Option<Value>) -> Result<Value> {
    let q = q.as_ref().and_then(|v| v.as_str()).unwrap_or("");
    let category = category.as_ref().and_then(|v| v.as_str()).unwrap_or("all");
    let needle = norm(q);
    let pool: Vec<&Entry> = index().iter()
        .filter(|i| category == "all" || i.category == category).collect();
    if needle.is_empty() {
        return Ok(Value::Array(pool.iter().map(|i| i.value.clone()).collect()));
    }
    let tokens: Vec<&str> = needle.split(' ').collect();
    let q_lower = q.trim().to_lowercase();
    let mut scored: Vec<(&Entry, i64)> = Vec::new();
    for i in pool {
        if !tokens.iter().all(|t| i.haystack.contains(t)) { continue; }
        let mut score = 0i64;
        if i.symbol == needle || i.symbol_raw.to_lowercase() == q_lower { score += 100; }
        if i.aliases.iter().any(|a| a == &needle) { score += 90; }
        if i.category == "indices" && i.aliases.iter().any(|a| a == &needle) { score += 5; }
        if i.name == needle { score += 80; }
        if i.name.starts_with(&needle) || i.symbol.starts_with(&needle) { score += 50; }
        if i.aliases.iter().any(|a| a.starts_with(&needle)) { score += 40; }
        if i.name.contains(&needle) || i.symbol.contains(&needle) { score += 20; }
        scored.push((i, score));
    }
    scored.sort_by(|a, b| b.1.cmp(&a.1));
    Ok(Value::Array(scored.iter().map(|(i, _)| i.value.clone()).collect()))
}
