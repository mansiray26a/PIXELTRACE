export default function PageTitle({ eyebrow, title, action }) {
  return (
    <header className="page-title">
      <div><span>{eyebrow}</span><h1>{title}</h1></div>
      {action}
    </header>
  );
}
