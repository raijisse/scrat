use crate::aggregation::compute_monthly_snapshots;
use crate::net_worth::compute_net_worth;
use crate::projection::compute_projection;
use crate::storage;
use chrono::{Datelike, Local};
use std::fmt::Write;
use std::fs;

/// Generate a styled HTML dashboard for iOS Shortcut (Quick Look renders HTML).
pub fn refresh_dashboard(profile: &str) {
    let data = storage::load_data(profile);
    let today = Local::now().date_naive();
    let projection = compute_projection(&data, today);
    let snapshots = compute_monthly_snapshots(&data);

    let total_pct = if projection.total_target > 0.0 {
        (projection.total_current / projection.total_target) * 100.0
    } else {
        100.0
    };

    let target_info = match projection.estimated_target_date {
        Some(d) if d <= data.objective_deadline => format!(
            "Target atteint en <span style=\"color:#00ff9f\">{}</span> ✓",
            format_month_year(d)
        ),
        Some(d) => format!(
            "Target atteint en <span style=\"color:#ff9f43\">{}</span> ⚠",
            format_month_year(d)
        ),
        None => "Pas assez de données pour projeter".into(),
    };

    let total_bar_color = if projection.estimated_target_date
        .map(|d| d <= data.objective_deadline)
        .unwrap_or(false)
    {
        "#00ff9f"
    } else {
        "#ff9f43"
    };

    let mut html = String::new();

    // HTML header with full inline CSS
    write!(html, r#"<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<style>
  @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700&display=swap');
  * {{ margin:0; padding:0; box-sizing:border-box; }}
  body {{
    font-family: 'JetBrains Mono', 'SF Mono', 'Menlo', monospace;
    background: #0a0a0f;
    color: #c0c0d0;
    padding: 16px;
    font-size: 13px;
    line-height: 1.5;
    -webkit-text-size-adjust: 100%;
  }}
  .header {{
    border: 1px solid #1a1a2e;
    border-radius: 6px;
    background: #0f0f1a;
    padding: 14px 16px;
    margin-bottom: 12px;
  }}
  .header-title {{
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 3px;
    color: #6a6a8a;
    margin-bottom: 8px;
  }}
  .header-balance {{
    font-size: 22px;
    font-weight: 700;
    color: #e0e0f0;
  }}
  .header-target {{
    color: #6a6a8a;
    font-weight: 400;
  }}
  .header-projection {{
    font-size: 12px;
    margin-top: 8px;
    color: #6a6a8a;
  }}
  .progress {{
    position: relative;
    height: 8px;
    background: #0a0a0f;
    border: 1px solid #1a1a2e;
    border-radius: 4px;
    overflow: hidden;
    margin-top: 10px;
  }}
  .progress-fill {{
    height: 100%;
    border-radius: 3px;
    transition: width 0.3s;
  }}
  .cards {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin-bottom: 12px;
  }}
  .card {{
    border: 1px solid #1a1a2e;
    border-radius: 6px;
    background: #0f0f1a;
    padding: 12px;
    border-top: 2px solid;
  }}
  .card-label {{
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 1.5px;
    margin-bottom: 6px;
  }}
  .card-balance {{
    font-size: 16px;
    font-weight: 700;
    margin-bottom: 2px;
  }}
  .card-target {{
    font-size: 11px;
    color: #6a6a8a;
    margin-bottom: 8px;
  }}
  .card-stats {{
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    margin-top: 8px;
  }}
  .stat-label {{ color: #6a6a8a; }}
  .stat-value {{ font-weight: 600; }}
  .stat-positive {{ color: #00ff9f; }}
  .stat-negative {{ color: #ff5555; }}
  .pct {{
    font-size: 11px;
    font-weight: 600;
    margin-top: 4px;
    text-align: right;
  }}
  .footer {{
    text-align: center;
    font-size: 10px;
    color: #3a3a5a;
    margin-top: 16px;
    letter-spacing: 1px;
  }}
</style>
</head>
<body>
"#).unwrap();

    // Total header card
    write!(html, r#"<div class="header">
  <div class="header-title">FINANCIAL PLANNER</div>
  <div class="header-balance">{} <span class="header-target">/ {}</span></div>
  <div class="progress"><div class="progress-fill" style="width:{:.1}%;background:{}"></div></div>
  <div class="header-projection">{}</div>
</div>
"#,
        format_euro(projection.total_current),
        format_euro(projection.total_target),
        total_pct.min(100.0),
        total_bar_color,
        target_info,
    ).unwrap();

    // Account cards grid
    write!(html, r#"<div class="cards">"#).unwrap();

    for ap in &projection.per_account {
        let account = data.accounts.iter().find(|a| a.id == ap.account_id).unwrap();
        let pct = if ap.target > 0.0 {
            (ap.current_balance / ap.target) * 100.0
        } else {
            100.0
        };

        let acct_snaps: Vec<_> = snapshots
            .iter()
            .filter(|s| s.account_id == ap.account_id)
            .collect();
        let total_contrib: f64 = acct_snaps.iter().map(|s| s.total_contributions).sum();
        let total_gain: f64 = acct_snaps.iter().map(|s| s.capital_gain).sum();
        let gain_class = if total_gain >= 0.0 { "stat-positive" } else { "stat-negative" };
        let gain_sign = if total_gain >= 0.0 { "+" } else { "" };

        write!(html, r#"
<div class="card" style="border-top-color:{}">
  <div class="card-label" style="color:{}">{}</div>
  <div class="card-balance" style="color:{}">{}</div>
  <div class="card-target">/ {}</div>
  <div class="progress"><div class="progress-fill" style="width:{:.1}%;background:{}"></div></div>
  <div class="pct" style="color:{}">{:.1}%</div>
  <div class="card-stats">
    <div><span class="stat-label">versé </span><span class="stat-value">+{}</span></div>
    <div><span class="stat-label">±val </span><span class="stat-value {}">{}{}</span></div>
  </div>
</div>"#,
            account.color,
            account.color,
            account.label.to_uppercase(),
            account.color,
            format_euro(ap.current_balance),
            format_euro(ap.target),
            pct.min(100.0),
            account.color,
            account.color,
            pct,
            format_euro(total_contrib),
            gain_class,
            gain_sign,
            format_euro(total_gain),
        ).unwrap();
    }

    write!(html, r#"</div>"#).unwrap();

    // Property section (only if properties exist)
    let net_worth = compute_net_worth(&data);
    if !net_worth.properties.is_empty() {
        // Section header
        write!(html, r#"
<div class="header" style="margin-top:12px">
  <div class="header-title">PATRIMOINE</div>
</div>
<div class="cards">"#).unwrap();

        for prop in &net_worth.properties {
            let ownership_pct = if prop.estimated_value > 0.0 {
                (prop.equity / prop.estimated_value) * 100.0
            } else {
                0.0
            };

            write!(html, r#"
<div class="card" style="border-top-color:#4a9eff">
  <div class="card-label" style="color:#4a9eff">{}</div>
  <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:2px">
    <span style="color:#6a6a8a">Valeur</span>
    <span style="color:#e0e0f0;font-weight:600">{}</span>
  </div>
  <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:2px">
    <span style="color:#6a6a8a">CRD</span>
    <span style="color:#ff9f43;font-weight:600">-{}</span>
  </div>
  <div style="border-top:1px solid #1a1a2e;margin:4px 0"></div>
  <div style="display:flex;justify-content:space-between;font-size:14px">
    <span style="color:#6a6a8a">Equity ({}%)</span>
    <span style="color:#4a9eff;font-weight:700">{}</span>
  </div>
  <div class="progress"><div class="progress-fill" style="width:{:.1}%;background:#4a9eff"></div></div>
  <div class="pct" style="color:#4a9eff">{:.1}%</div>
</div>"#,
                prop.label.to_uppercase(),
                format_euro(prop.estimated_value),
                format_euro(prop.crd),
                (prop.share * 100.0).round() as i32,
                format_euro(prop.equity),
                ownership_pct.min(100.0),
                ownership_pct,
            ).unwrap();
        }

        write!(html, r#"</div>"#).unwrap();

        // Net worth summary
        write!(html, r#"
<div class="header" style="margin-top:12px">
  <div class="header-title">NET WORTH</div>
  <div style="display:flex;justify-content:space-between;font-size:13px;margin-top:6px">
    <span style="color:#6a6a8a">Épargne</span>
    <span style="color:#e0e0f0;font-weight:600">{}</span>
  </div>
  <div style="display:flex;justify-content:space-between;font-size:13px;margin-top:4px">
    <span style="color:#6a6a8a">Equity immo</span>
    <span style="color:#4a9eff;font-weight:600">{}</span>
  </div>
  <div style="border-top:1px solid #1a1a2e;margin:6px 0"></div>
  <div style="display:flex;justify-content:space-between;font-size:16px">
    <span style="color:#e0e0f0;font-weight:700">TOTAL</span>
    <span style="color:#e0e0f0;font-weight:700">{}</span>
  </div>
</div>"#,
            format_euro(net_worth.total_savings),
            format_euro(net_worth.total_equity),
            format_euro(net_worth.total),
        ).unwrap();
    }

    // Footer
    write!(html, r#"
<div class="footer">MIS À JOUR: {}</div>
</body>
</html>"#,
        Local::now().format("%d/%m/%Y %H:%M").to_string().to_uppercase()
    ).unwrap();

    let path = storage::dashboard_file_path(profile);
    fs::write(&path, html).expect("Failed to write dashboard.html");
}

fn format_euro(n: f64) -> String {
    let abs = n.abs();
    let formatted = if abs >= 1000.0 {
        // Split into thousands with space separator
        let whole = abs as i64;
        let thousands = whole / 1000;
        let remainder = whole % 1000;
        if remainder == 0 {
            format!("{}\u{202f}000", thousands)
        } else {
            format!("{}\u{202f}{:03}", thousands, remainder)
        }
    } else {
        format!("{}", abs as i64)
    };

    if n < 0.0 {
        format!("-{}\u{202f}€", formatted)
    } else {
        format!("{}\u{202f}€", formatted)
    }
}

fn format_month_year(d: chrono::NaiveDate) -> String {
    let months = [
        "janvier", "février", "mars", "avril", "mai", "juin",
        "juillet", "août", "septembre", "octobre", "novembre", "décembre",
    ];
    let m = d.month() as usize;
    format!("{} {}", months[m - 1], d.year())
}
