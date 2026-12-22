export default function PageTitle({ eyebrow, title, description, action }) {
  return (
    <header className="page-title">
      <div className="page-title-copy">
        <span>{eyebrow}</span>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="page-title-action">{action}</div>}
    </header>
  );
}
