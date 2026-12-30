export function Field({ label, error, ...rest }) {
  return (
    <label className="field">
      {label}
      <input {...rest} />
      {error && <span role="alert">{error}</span>}
    </label>
  );
}
