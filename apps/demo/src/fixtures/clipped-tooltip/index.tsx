import "./styles.css";

export function ClippedTooltip() {
  return (
    <section className="dashboard-site">
      <header className="dashboard-header">
        <div className="dashboard-logo">
          <img src="/cursor-mascot.png" alt="Northstar cursor mascot" />
          <span>Northstar</span>
        </div>
        <button type="button" className="dashboard-avatar">HA</button>
      </header>
      <div className="dashboard-copy">
        <p>Business overview</p>
        <h2>Good morning, Hridya</h2>
      </div>
      <div className="dashboard-grid">
        <article className="card">
          <p className="card-kicker">Total revenue</p>
          <h3 className="card-title">£84,240.00</h3>
          <span className="dashboard-trend">12.4% from last month</span>
          <button className="info" type="button" aria-label="Explain total revenue">
            i
          </button>
          <div className="tooltip" role="tooltip">
            Revenue is up 12% this quarter
          </div>
        </article>
        <article className="dashboard-card dashboard-card-pink">
          <p>New customers</p>
          <strong>1,429</strong>
          <span>8.1% from last month</span>
        </article>
        <article className="dashboard-card dashboard-card-yellow">
          <p>Conversion rate</p>
          <strong>7.8%</strong>
          <span>0.6% from last month</span>
        </article>
      </div>
      <div className="dashboard-banner">
        <span>Revenue</span>
        <div className="dashboard-chart" aria-label="Revenue trend for the last seven months">
          {[42, 55, 48, 72, 66, 82, 94].map((height, index) => (
            <i key={index} style={{ height: `${height}%` }} />
          ))}
        </div>
      </div>
    </section>
  );
}
