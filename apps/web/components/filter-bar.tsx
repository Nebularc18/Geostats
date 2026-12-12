"use client";

import styles from "./filter-bar.module.css";

import { useId, useState, type ReactNode } from "react";
import { Search, SlidersHorizontal } from "lucide-react";

type FilterBarProps = {
  label: string;
  placeholder: string;
  query: string;
  onQuery: (value: string) => void;
  active: boolean;
  onClear: () => void;
  children: ReactNode;
  chips?: ReactNode;
};

export function FilterBar({ label, placeholder, query, onQuery, active, onClear, children, chips }: FilterBarProps) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return (
    <section className={`panel ${styles.tools}`} aria-label={label}>
      <div className={styles.search}>
        <label>
          <Search size={18} />
          <input
            aria-label={label}
            type="search"
            placeholder={placeholder}
            value={query}
            onChange={(event) => onQuery(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="secondary-button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal size={16} />
          Filters
        </button>
        {active && (
          <button type="button" className="secondary-button" onClick={onClear}>
            Clear filters
          </button>
        )}
      </div>
      <div id={id} hidden={!expanded} className={styles.fields}>
        <div className="map-filter-grid">{children}</div>
      </div>
      {chips}
    </section>
  );
}
