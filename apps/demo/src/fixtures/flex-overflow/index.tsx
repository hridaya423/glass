import "./styles.css";

const FILES = [
  { name: "budget.xlsx", initials: "JD", badge: "Owner" },
  { name: "Q3-revenue-consolidated-final-v7-APPROVED-by-finance.xlsx", initials: "AM", badge: "Admin" },
  { name: "notes.md", initials: "KS", badge: "Viewer" },
];

export function FlexOverflow() {
  return (
    <div>
      {FILES.map((f) => (
        <div className="row" key={f.name}>
          <div className="avatar">{f.initials}</div>
          <div className="name">{f.name}</div>
          <div className="badge">{f.badge}</div>
        </div>
      ))}
    </div>
  );
}
