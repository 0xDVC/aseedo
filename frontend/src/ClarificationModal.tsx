export interface ClarificationCandidate {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
}

export interface ClarificationPrompt {
  readonly ref: string;
  readonly correlationId: string;
  readonly candidates: readonly ClarificationCandidate[];
}

interface ClarificationModalProps {
  readonly prompt: ClarificationPrompt;
  readonly onPick: (chosenNodeId: string) => void;
  readonly onDismiss: () => void;
}

export function ClarificationModal({ prompt, onPick, onDismiss }: ClarificationModalProps) {
  return (
    <div
      className="clarification-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clarification-title"
    >
      <div className="clarification-panel">
        <h2 id="clarification-title" className="clarification-title">
          Which &ldquo;{prompt.ref}&rdquo;?
        </h2>
        <p className="clarification-hint">Pick the node you meant. The diagram will not change until you choose.</p>
        <ul className="clarification-list">
          {prompt.candidates.map((c) => (
            <li key={c.id}>
              <button type="button" className="clarification-option" onClick={() => onPick(c.id)}>
                <span className="clarification-option-name">{c.name}</span>
                <span className="clarification-option-meta">{c.kind}</span>
                <span className="clarification-option-id">{c.id}</span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="clarification-dismiss" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
