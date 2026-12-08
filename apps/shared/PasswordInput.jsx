import React, { useId, useRef, useState } from 'react';
import { IconEye, IconEyeOff } from './Icons.jsx';

/**
 * Accessible password input with a show/hide visibility toggle.
 * Preserves value, cursor position, and active input focus when toggled,
 * and avoids nesting the toggle <button> inside a <label> element.
 */
export default function PasswordInput({
  id,
  label = null,
  hint = null,
  groupClassName = 'field-group',
  labelClassName = 'field-label',
  className = 'input-control',
  leadingIcon = null,
  toggleLabelShow = 'Show password',
  toggleLabelHide = 'Hide password',
  disabled = false,
  ...inputProps
}) {
  const autoId = useId();
  const resolvedId = id || autoId;
  const [visible, setVisible] = useState(false);
  const inputRef = useRef(null);

  function handleToggle() {
    const el = inputRef.current;
    const wasFocused = typeof document !== 'undefined' && document.activeElement === el;
    const start = el && typeof el.selectionStart === 'number' ? el.selectionStart : null;
    const end = el && typeof el.selectionEnd === 'number' ? el.selectionEnd : null;

    setVisible((prev) => !prev);

    if (el && (wasFocused || start !== null)) {
      requestAnimationFrame(() => {
        if (wasFocused) el.focus({ preventScroll: true });
        if (start !== null && end !== null && typeof el.setSelectionRange === 'function') {
          try {
            el.setSelectionRange(start, end);
          } catch {}
        }
      });
    }
  }

  const classes = [
    className,
    leadingIcon ? 'input-control--with-icon' : '',
    'input-control--with-toggle',
  ]
    .filter(Boolean)
    .join(' ');

  const control = (
    <div className="input-icon-wrap">
      {leadingIcon && <span className="input-icon">{leadingIcon}</span>}
      <input
        {...inputProps}
        id={resolvedId}
        ref={inputRef}
        disabled={disabled}
        type={visible ? 'text' : 'password'}
        className={classes}
      />
      <button
        type="button"
        className="input-toggle-btn"
        disabled={disabled}
        aria-label={visible ? toggleLabelHide : toggleLabelShow}
        aria-pressed={visible}
        title={visible ? toggleLabelHide : toggleLabelShow}
        onMouseDown={(e) => e.preventDefault()}
        onClick={handleToggle}
      >
        {visible ? <IconEyeOff size={17} /> : <IconEye size={17} />}
      </button>
    </div>
  );

  if (!label && !hint) {
    return control;
  }

  return (
    <div className={groupClassName}>
      {label && (
        <label className={labelClassName} htmlFor={resolvedId}>
          {label}
        </label>
      )}
      {control}
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}
