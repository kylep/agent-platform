import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api, apiErrorMessage } from "../api";
import { Banner } from "@ap/ui/banner";
import { Input } from "@ap/ui/field";
import { useTitle } from "../lib/title";

// Every village game term in one plain sentence (plan §9), served from
// village/glossary.py at /api/village/glossary. The Live page links a term's
// first appearance here as /village/glossary#<term>.

export const termAnchor = (term: string) => term.replace(/[^a-z]+/gi, "-").toLowerCase();

export default function VillageGlossary() {
  useTitle("Village glossary");
  const [terms, setTerms] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const { hash } = useLocation();

  useEffect(() => {
    api<{ terms: Record<string, string> }>("/api/village/glossary")
      .then((r) => setTerms(r.terms))
      .catch((e) => { setError(apiErrorMessage(e, "Could not load the glossary.")); setTerms({}); });
  }, []);

  useEffect(() => {
    if (!terms || !hash) return;
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [terms, hash]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.entries(terms ?? {})
      .filter(([t, s]) => !needle || t.toLowerCase().includes(needle) || s.toLowerCase().includes(needle))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [terms, q]);

  return (
    <div className="page">
      <p className="mb-1 text-sm"><Link to="/village">← Village</Link></p>
      <h1>Village glossary</h1>
      <p className="text-sm text-muted">Every word the village uses, in one plain sentence each.</p>
      {error && <Banner variant="danger">{error}</Banner>}
      <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a term"
             aria-label="Find a term" className="mb-4 w-full max-w-sm" />
      {terms === null ? <p className="text-muted">Loading…</p>
        : rows.length === 0 ? <p className="text-muted">No term matches “{q}”.</p>
        : <dl className="village-glossary">
            {rows.map(([t, s]) => {
              const id = termAnchor(t);
              return (
                <div key={t} id={id} className="village-glossary-row" data-current={hash === `#${id}` || undefined}>
                  <dt>{t}</dt>
                  <dd>{s}</dd>
                </div>
              );
            })}
          </dl>}
    </div>
  );
}
