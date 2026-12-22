import { useEffect, useRef } from "react";

export default function SelectAllCheckbox({ checked, indeterminate, disabled = false, onChange, label }) {
  const inputRef = useRef(null);

  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <input
      ref={inputRef}
      className="history-checkbox"
      type="checkbox"
      checked={checked}
      aria-label={label}
      aria-checked={indeterminate ? "mixed" : checked}
      disabled={disabled}
      onChange={onChange}
    />
  );
}
