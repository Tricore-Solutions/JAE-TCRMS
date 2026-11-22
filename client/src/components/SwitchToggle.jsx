/** Switch styled like finance equal-split toggle, using JAE-TCRMS brand blue. */
export default function SwitchToggle({
  checked,
  onChange,
  label,
  id,
  disabled = false,
}) {
  const inputId = id || 'switch-toggle';

  return (
    <label
      htmlFor={inputId}
      className={`relative flex items-center gap-3 select-none ${
        disabled ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'
      }`}
      style={{
        '--pc-switch-text': '#0f172a',
        '--pc-switch-on': '#1D72B8',
        '--pc-switch-on-border': '#1864a3',
      }}
    >
      <input
        id={inputId}
        type="checkbox"
        role="switch"
        className="peer sr-only"
        checked={!!checked}
        disabled={disabled}
        aria-checked={!!checked}
        onChange={(e) => onChange?.(e.target.checked)}
      />
      <span
        aria-hidden="true"
        className={`relative flex-none w-11 h-[26px] rounded-full border transition-colors duration-150 ${
          checked
            ? 'bg-[var(--pc-switch-on)] border-[var(--pc-switch-on-border)]'
            : 'bg-gray-200 border-gray-300'
        } peer-focus-visible:ring-[3px] ${
          checked
            ? 'peer-focus-visible:ring-[rgba(29,114,184,0.35)]'
            : 'peer-focus-visible:ring-gray-400/45'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 flex items-center justify-center w-5 h-5 rounded-full bg-white shadow-[0_1px_2px_rgba(16,24,40,0.18)] transition-transform duration-150 ${
            checked ? 'translate-x-[18px]' : 'translate-x-0'
          }`}
        >
          <svg
            className={`w-3 h-3 text-[var(--pc-switch-on)] transition-opacity duration-150 ${
              checked ? 'opacity-100' : 'opacity-0'
            }`}
            viewBox="0 0 12 12"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M2.5 6.2L4.8 8.5L9.5 3.5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </span>
      {label ? (
        <span className="text-[13px] font-semibold leading-snug text-[var(--pc-switch-text)]">
          {label}
        </span>
      ) : null}
    </label>
  );
}
