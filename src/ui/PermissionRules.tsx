import type { JSX } from "preact";
import { useState } from "preact/hooks";
import type { PermissionRuleSet, SettingView } from "../acp/types";
import { Icon } from "./Icon";
import { Segments } from "./Segments";

// Settings > Agent > Permissions > Rules: the user's permission rules, listed like the trusted folders,
// with a field to add one. The agent checks each and refuses what it cannot read; a project's own
// rules live in its .localcode/settings.json and are not shown here.

export type RuleKind = keyof PermissionRuleSet;
/** In the order the agent checks them. */
export const RULE_KINDS: RuleKind[] = ["deny", "ask", "allow"];
const KIND_LABEL: Record<RuleKind, string> = { allow: "Allow", ask: "Ask", deny: "Deny" };
/** The add field's choice, most used first. */
const ADD_KINDS: RuleKind[] = ["allow", "ask", "deny"];

/** The rules with `rule` put under `kind` (and taken out of the others). */
export function withRule(set: PermissionRuleSet, kind: RuleKind, rule: string): PermissionRuleSet {
  const out = { ...set };
  for (const k of RULE_KINDS) out[k] = set[k].filter((r) => r !== rule);
  out[kind] = [...out[kind], rule];
  return out;
}

/** The rules without `rule` under `kind`. */
export function withoutRule(set: PermissionRuleSet, kind: RuleKind, rule: string): PermissionRuleSet {
  return { ...set, [kind]: set[kind].filter((r) => r !== rule) };
}

export function PermissionRules({ s, save }: { s: SettingView; save: (value: unknown) => Promise<string | null> }): JSX.Element | null {
  const [kind, setKind] = useState<RuleKind>("allow");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // Agents that do not send the rules only show how many there are.
  const set = s.rules;
  if (!set) return null;
  const rows = RULE_KINDS.flatMap((k) => set[k].map((rule) => ({ k, rule })));

  const add = async () => {
    const rule = draft.trim();
    if (!rule || busy) return;
    setBusy(true);
    // The agent's refusal shows under the row; the field keeps the text to fix it.
    const refused = await save(withRule(set, kind, rule));
    setBusy(false);
    if (!refused) setDraft("");
  };

  return (
    <div class="set-rules">
      {rows.length ? (
        <ul class="set-list" aria-label="Permission rules">
          {rows.map(({ k, rule }) => (
            <li key={`${k}:${rule}`}>
              <span class={`set-rule-kind is-${k}`}>{KIND_LABEL[k]}</span>
              <span class="set-path" title={rule}>{rule}</span>
              <button
                type="button" class="icon-button" aria-label={`Remove ${KIND_LABEL[k].toLowerCase()} rule ${rule}`} title="Remove"
                onClick={() => void save(withoutRule(set, k, rule))}
              >
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p class="set-list-none">No rules yet. Deny comes first, then ask, then allow.</p>
      )}
      <div class="set-rule-add">
        <span class="sr-only" id="set-rule-kind">Kind of the new rule</span>
        <Segments choices={ADD_KINDS} cur={kind} labelId="set-rule-kind" pick={(c) => setKind(c as RuleKind)} labelOf={(c) => KIND_LABEL[c as RuleKind]} />
        <input
          type="text" class="set-input" value={draft} placeholder="shell(npm test)" aria-label="New rule" spellcheck={false}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); void add(); }
            // Escape clears what was typed first; an empty field leaves it to the dialog.
            else if (e.key === "Escape" && draft) { e.preventDefault(); setDraft(""); }
          }}
        />
        <button type="button" class="button-quiet" disabled={!draft.trim() || busy} onClick={() => void add()}>Add</button>
      </div>
    </div>
  );
}
