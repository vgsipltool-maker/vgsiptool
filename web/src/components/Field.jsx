/* One labelled form field with its server error underneath: same markup/classes as fld() in the existing page. */
export function Field({ label, id, error, hint, children, ...input }) {
  return (
    <div className={'f' + (error ? ' bad' : '')}>
      <label htmlFor={id}>{label}</label>
      {children || <input id={id} {...input} />}
      {hint ? <div className="hint">{hint}</div> : null}
      <div className="err">{error || ''}</div>
    </div>
  );
}
