import type { ReactNode } from 'react';

export function HistoryTable({ label, columns, children }: { label: string; columns: string[]; children: ReactNode }) {
  return <div className="pulso-table-scroll" role="region" aria-label={label} tabIndex={0}>
    <table className="pulso-table" aria-label={label}>
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}
