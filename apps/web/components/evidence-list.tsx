"use client";

export type ChallengeEvidence = {
  date: string;
  gcCode: string;
  name: string;
};

export function EvidenceList({
  evidence,
  limited,
}: {
  evidence: ChallengeEvidence[];
  limited: boolean;
}) {
  if (!evidence.length) return null;
  return (
    <details className="challenge-evidence">
      <summary>
        View supporting finds ({evidence.length}
        {limited ? "+" : ""})
      </summary>
      <div>
        {evidence.map((row, index) => (
          <p key={`${row.gcCode}-${row.date}-${index}`}>
            <time>{row.date}</time>
            <a
              href={`https://coord.info/${row.gcCode}`}
              target="_blank"
              rel="noreferrer"
            >
              {row.gcCode}
            </a>
            <span>{row.name}</span>
          </p>
        ))}
      </div>
      {limited && <small>Showing the first 500 supporting finds.</small>}
    </details>
  );
}
