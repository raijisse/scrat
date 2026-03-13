use crate::aggregation::compute_monthly_snapshots;
use crate::net_worth::compute_net_worth;
use crate::projection::compute_projection;
use crate::storage;
use chrono::{Datelike, Local};
use std::fmt::Write;
use std::fs;

/// Generate a static HTML dashboard for all profiles.
/// Pure static HTML — works in iOS Quick Look (no JS needed).
/// Matches the mobile app layout: single-column cards, same visual hierarchy.
/// `all_portfolio_values` maps profile_id -> (account_id -> market_value).
pub fn refresh_dashboard(
    _triggered_by: &str,
    all_portfolio_values: &std::collections::HashMap<String, std::collections::HashMap<String, f64>>,
) {
    let profiles_config = storage::load_profiles();
    let today = Local::now().date_naive();
    let updated_at = Local::now()
        .format("%d/%m/%Y %H:%M")
        .to_string()
        .to_uppercase();

    let mut html = String::new();

    write!(html, r#"<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>
  * {{ margin:0; padding:0; box-sizing:border-box; }}
  body {{
    font-family: 'JetBrains Mono', 'SF Mono', 'Menlo', monospace;
    background: #0a0a0f;
    color: #c0c0d0;
    padding: 12px;
    font-size: 13px;
    line-height: 1.5;
    -webkit-text-size-adjust: 100%;
  }}
  .app-header {{
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: 1px solid #1a1a2e;
    border-radius: 8px;
    background: #0f0f1a;
    margin-bottom: 16px;
  }}
  .app-title {{
    font-size: 14px;
    font-weight: 700;
    color: #e0e0f0;
    letter-spacing: 2px;
  }}
  .profile-divider {{
    border: none;
    border-top: 1px solid #2a2a4e;
    margin: 24px 0 16px;
  }}
  .profile-name {{
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 1.5px;
    padding: 4px 0 12px;
  }}
  .sections {{
    display: flex;
    flex-direction: column;
    gap: 16px;
  }}
  .card {{
    border: 1px solid #1a1a2e;
    border-radius: 8px;
    background: #0f0f1a;
    overflow: hidden;
  }}
  .card-header {{
    padding: 8px 12px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 1.5px;
    text-transform: uppercase;
    border-bottom: 1px solid #1a1a2e;
    color: #8a8aa0;
  }}
  .card-body {{
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }}
  /* Progress bar — matches app ProgressBar component */
  .progress {{
    position: relative;
    height: 16px;
    background: #0a0a0f;
    border: 1px solid #1a1a2e;
    border-radius: 4px;
    overflow: hidden;
  }}
  .progress-fill {{
    height: 100%;
    opacity: 0.85;
  }}
  .progress-tick {{
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    background: #8a8aa0;
    opacity: 0.3;
  }}
  .progress-label {{
    position: absolute;
    right: 6px;
    top: 50%;
    transform: translateY(-50%);
    font-size: 10px;
    font-weight: 600;
    color: #e0e0f0;
  }}
  /* Balance line */
  .balance-line {{
    font-size: 16px;
    font-weight: 700;
  }}
  .balance-sep {{
    color: #8a8aa0;
  }}
  .balance-target {{
    color: #8a8aa0;
  }}
  /* Stats row */
  .stats-row {{
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }}
  .projection-text {{
    font-size: 12px;
    font-weight: 500;
  }}
  .streak-text {{
    font-size: 11px;
    font-weight: 600;
    color: #ffb300;
    white-space: nowrap;
  }}
  /* Detail rows (account details) */
  .detail-row {{
    display: flex;
    justify-content: space-between;
    font-size: 11px;
  }}
  .detail-label {{
    color: #8a8aa0;
  }}
  .detail-value {{
    font-weight: 600;
    color: #e0e0f0;
  }}
  /* Ultimate target specifics */
  .ultimate-countdown {{
    font-size: 12px;
    font-weight: 500;
    color: #d4a843;
  }}
  .ultimate-deadline {{
    margin-left: 8px;
    font-size: 11px;
    font-weight: 400;
    color: #8a8aa0;
    opacity: 0.7;
  }}
  .ultimate-pace {{
    font-size: 11px;
    color: #8a8aa0;
  }}
  .checkpoints {{
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    margin-top: 4px;
  }}
  .checkpoint {{
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
  }}
  .checkpoint-year {{
    font-size: 10px;
    color: #8a8aa0;
  }}
  .checkpoint-value {{
    font-size: 11px;
    font-weight: 600;
    color: #e0e0f0;
  }}
  /* Property rows */
  .prop-row {{
    display: flex;
    justify-content: space-between;
    font-size: 12px;
  }}
  .prop-label {{
    color: #8a8aa0;
  }}
  .prop-value {{
    font-weight: 600;
    color: #e0e0f0;
  }}
  .prop-separator {{
    border-top: 1px solid #1a1a2e;
    margin: 2px 0;
  }}
  /* Net worth */
  .nw-row {{
    display: flex;
    justify-content: space-between;
    font-size: 13px;
  }}
  .nw-label {{
    color: #8a8aa0;
  }}
  .nw-value {{
    font-weight: 600;
    color: #e0e0f0;
  }}
  .nw-separator {{
    border-top: 1px solid #1a1a2e;
    margin: 2px 0;
  }}
  .nw-total {{
    font-size: 16px;
    font-weight: 700;
  }}
  /* Badges */
  .badges-row {{
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }}
  .badge {{
    display: inline-block;
    font-size: 10px;
    padding: 3px 8px;
    border-radius: 4px;
  }}
  .badge-on {{
    background: rgba(255, 179, 0, 0.1);
    color: #ffb300;
    border: 1px solid #ffb300;
  }}
  .badge-off {{
    background: transparent;
    color: #2a2a4e;
    border: 1px solid #1a1a2e;
  }}
  /* Footer */
  .footer {{
    text-align: center;
    font-size: 10px;
    color: #2a2a4e;
    margin-top: 20px;
    letter-spacing: 1px;
  }}
  /* Colors */
  .c-green {{ color: #00ff9f; }}
  .c-red {{ color: #ff5555; }}
  .c-orange {{ color: #ff9f43; }}
  .c-gold {{ color: #d4a843; }}
  .c-cyan {{ color: #00d4ff; }}
  .c-amber {{ color: #ffb300; }}
</style>
</head>
<body>
"#).unwrap();

    // App header
    write!(html, r#"<div class="app-header">
  <span class="app-title">SCRAT</span>
</div>
"#).unwrap();

    for (i, profile) in profiles_config.profiles.iter().enumerate() {
        let data = storage::load_data(&profile.id);
        let currency_symbol = currency_to_symbol(&data.currency);
        let empty = std::collections::HashMap::new();
        let portfolio_values = all_portfolio_values.get(&profile.id).unwrap_or(&empty);
        let projection = compute_projection(&data, today, portfolio_values);
        let snapshots = compute_monthly_snapshots(&data);
        let net_worth = compute_net_worth(&data, portfolio_values);

        // Profile divider (between profiles, not before the first)
        if i > 0 {
            write!(html, r#"<hr class="profile-divider">"#).unwrap();
        }

        // Profile name (only if multiple profiles)
        if profiles_config.profiles.len() > 1 {
            write!(html, r#"<div class="profile-name" style="color:{color}">{name}</div>
"#,
                color = profile.color,
                name = profile.name.to_uppercase(),
            ).unwrap();
        }

        write!(html, r#"<div class="sections">"#).unwrap();

        // ─── 1. OBJECTIF LONG TERME (Ultimate Target) ───
        if let Some(ut) = &data.ultimate_target {
            let current_nw = net_worth.total;
            let progress_pct = (current_nw / ut.amount * 100.0).min(100.0);

            // Monthly growth = savings contributions + capital gains + CRD repayment
            let savings_monthly: f64 = projection.per_account.iter()
                .map(|a| a.monthly_avg_contribution + a.monthly_avg_gain)
                .sum();
            let crd_monthly = compute_monthly_crd_delta(&data);
            let monthly_avg = savings_monthly + crd_monthly;

            // Time remaining
            let deadline_months = ut.target_date.map(|td| {
                let now = today;
                (td.year() - now.year()) * 12 + (td.month() as i32 - now.month() as i32)
            });

            // Pace
            let pace_months = if monthly_avg > 0.0 {
                Some(((ut.amount - current_nw) / monthly_avg).ceil() as i32)
            } else {
                None
            };

            write!(html, r#"<section class="card" style="border-color:#d4a843">
  <div class="card-header" style="color:#d4a843">OBJECTIF LONG TERME</div>
  <div class="card-body">
    <div class="balance-line">
      <span class="c-gold">{current}</span>
      <span class="balance-sep"> / </span>
      <span class="balance-target">{target}</span>
    </div>
    {progress}
"#,
                current = format_money(current_nw, &currency_symbol),
                target = format_money(ut.amount, &currency_symbol),
                progress = progress_bar_html(progress_pct, "#d4a843", true),
            ).unwrap();

            // Countdown
            if let Some(dm) = deadline_months {
                if dm > 0 {
                    let date_str = ut.target_date.map(|d| format_month_year(d)).unwrap_or_default();
                    write!(html, r#"    <div class="ultimate-countdown">{duration} restants<span class="ultimate-deadline">{date}</span></div>
"#,
                        duration = format_duration(dm),
                        date = date_str,
                    ).unwrap();
                } else {
                    write!(html, r#"    <div class="ultimate-countdown">Échéance dépassée</div>
"#).unwrap();
                }
            }

            // Pace
            if let Some(pm) = pace_months {
                if pm > 0 {
                    let pace_indicator = if let Some(dm) = deadline_months {
                        if dm > 0 {
                            if pm <= dm { r#" <span class="c-green">✓</span>"# } else { r#" <span class="c-orange">⚠</span>"# }
                        } else { "" }
                    } else { "" };
                    write!(html, r#"    <div class="ultimate-pace">Au rythme actuel : {duration}{indicator}</div>
"#,
                        duration = format_duration(pm),
                        indicator = pace_indicator,
                    ).unwrap();
                }
            }

            // Yearly checkpoints
            let checkpoints = compute_yearly_checkpoints(current_nw, monthly_avg, ut.amount, today);
            if !checkpoints.is_empty() {
                write!(html, r#"    <div class="checkpoints">"#).unwrap();
                for (year, projected) in checkpoints.iter().take(5) {
                    write!(html, r#"<div class="checkpoint"><span class="checkpoint-year">{year}</span><span class="checkpoint-value">{value}</span></div>"#,
                        year = year,
                        value = format_money(*projected, &currency_symbol),
                    ).unwrap();
                }
                write!(html, r#"</div>
"#).unwrap();
            }

            write!(html, r#"  </div>
</section>
"#).unwrap();
        }

        // ─── 2. TOTAL ÉPARGNE ───
        let total_current = projection.total_current;
        let total_target = projection.total_target;
        let total_pct = if total_target > 0.0 {
            (total_current / total_target) * 100.0
        } else {
            100.0
        };

        let on_track = projection
            .estimated_target_date
            .map(|d| d <= data.objective_deadline)
            .unwrap_or(false);
        let bar_color = if on_track { "#00ff9f" } else { "#ff9f43" };

        let countdown = match projection.estimated_target_date {
            Some(d) => {
                let diff_ms = (d - today).num_days() as f64;
                let total_months = (diff_ms / 30.44).ceil() as i32;
                if total_months <= 0 {
                    "Objectif atteint !".to_string()
                } else {
                    format_duration(total_months)
                }
            }
            None => String::new(),
        };

        // Streak
        let month_set: std::collections::HashSet<String> =
            snapshots.iter().map(|s| s.month.clone()).collect();
        let mut months_sorted: Vec<String> = month_set.into_iter().collect();
        months_sorted.sort();
        months_sorted.reverse();
        let mut streak = 0usize;
        for month in &months_sorted {
            let contrib: f64 = snapshots
                .iter()
                .filter(|s| &s.month == month)
                .map(|s| s.total_contributions)
                .sum();
            if contrib > 0.0 { streak += 1; } else { break; }
        }

        write!(html, r#"<section class="card" style="border-color:#00ff9f">
  <div class="card-header" style="color:#00ff9f">TOTAL ÉPARGNE</div>
  <div class="card-body">
    <div class="balance-line">
      <span class="c-green">{current}</span>
      <span class="balance-sep"> / </span>
      <span class="balance-target">{target}</span>
    </div>
    {progress}
    <div class="stats-row">
      <div class="projection-text">"#,
            current = format_money(total_current, &currency_symbol),
            target = format_money(total_target, &currency_symbol),
            progress = progress_bar_html(total_pct.min(100.0), bar_color, false),
        ).unwrap();

        if !countdown.is_empty() {
            let color = if on_track { "#00ff9f" } else { "#ff9f43" };
            let icon = if on_track { "✓" } else { "⚠" };
            write!(html, r#"<span style="color:{color}">{countdown} {icon}</span>"#,
                color = color, countdown = countdown, icon = icon,
            ).unwrap();
        } else {
            write!(html, r#"<span style="color:#8a8aa0">Pas assez de données</span>"#).unwrap();
        }

        write!(html, r#"</div>"#).unwrap();

        if streak > 0 {
            write!(html, r#"
      <div class="streak-text">{streak} mois consécutif{s}</div>"#,
                streak = streak,
                s = if streak > 1 { "s" } else { "" },
            ).unwrap();
        }

        write!(html, r#"
    </div>
  </div>
</section>
"#).unwrap();

        // ─── 3. ACCOUNT CARDS (one per line) ───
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

            // Portfolio value for this account
            let portfolio_value = portfolio_values.get(&account.id).copied().unwrap_or(0.0);
            let has_portfolio = portfolio_value > 0.0;
            let cash_balance = ap.current_balance - portfolio_value;

            // When total_deposits is set, use it for accurate gain: total - deposits
            // Otherwise fall back to portfolio gain or snapshot sums
            let total_gains = if let Some(total_deposits) = account.total_deposits {
                ap.current_balance - total_deposits
            } else if has_portfolio {
                let total_cost: f64 = data.positions.iter()
                    .filter(|p| p.account_id == account.id)
                    .map(|p| p.shares * p.avg_cost)
                    .sum();
                portfolio_value - total_cost
            } else {
                acct_snaps.iter().map(|s| s.capital_gain).sum()
            };

            let gain_color = if total_gains >= 0.0 { "#00ff9f" } else { "#ff5555" };
            let gain_sign = if total_gains >= 0.0 { "+" } else { "" };

            write!(html, r#"<section class="card" style="border-color:{color}">
  <div class="card-header" style="color:{color}">{label}</div>
  <div class="card-body">
    <div class="balance-line">
      <span style="color:{color}">{balance}</span>
      <span class="balance-sep"> / </span>
      <span class="balance-target">{target}</span>
    </div>
    {progress}
"#,
                color = account.color,
                label = account.label.to_uppercase(),
                balance = format_money(ap.current_balance, &currency_symbol),
                target = format_money(ap.target, &currency_symbol),
                progress = progress_bar_html(pct.min(100.0), &account.color, true),
            ).unwrap();

            // Detail rows
            if has_portfolio {
                write!(html, r#"    <div class="detail-row">
      <span class="detail-label">espèces</span>
      <span class="detail-value">{cash}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">portefeuille</span>
      <span class="detail-value">{portfolio}</span>
    </div>
"#,
                    cash = format_money(cash_balance, &currency_symbol),
                    portfolio = format_money(portfolio_value, &currency_symbol),
                ).unwrap();
            }

            write!(html, r#"    <div class="detail-row">
      <span class="detail-label">versé</span>
      <span class="detail-value">+{contrib}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">plus-value</span>
      <span class="detail-value" style="color:{gain_color}">{gain_sign}{gain}</span>
    </div>
  </div>
</section>
"#,
                contrib = format_money(total_contrib, &currency_symbol),
                gain_color = gain_color,
                gain_sign = gain_sign,
                gain = format_money(total_gains, &currency_symbol),
            ).unwrap();
        }

        // ─── 4. BADGES ───
        let badge_defs = [
            ("premier_pas", "Premier pas"),
            ("regulier", "Régulier"),
            ("machine", "Machine"),
            ("club_10k", "10K Club"),
            ("demi_objectif", "Demi-objectif"),
            ("objectif_atteint", "Objectif atteint"),
            ("diversifie", "Diversifié"),
            ("long_terme", "Long terme"),
        ];

        let unlocked_count = data.badges.len();
        write!(html, r#"<section class="card" style="border-color:#1a1a2e">
  <div class="card-header" style="color:#ffb300">TROPHÉES ({unlocked}/{total})</div>
  <div class="card-body">
    <div class="badges-row">"#,
            unlocked = unlocked_count,
            total = badge_defs.len(),
        ).unwrap();

        for (id, label) in &badge_defs {
            let cls = if data.badges.contains_key(*id) { "badge-on" } else { "badge-off" };
            write!(html, r#"<span class="badge {cls}">{label}</span>"#,
                cls = cls,
                label = label,
            ).unwrap();
        }

        write!(html, r#"
    </div>
  </div>
</section>
"#).unwrap();

        // ─── 5. PROPERTIES ───
        if !net_worth.properties.is_empty() {
            for prop in &net_worth.properties {
                let ownership_pct = if prop.estimated_value > 0.0 {
                    (prop.equity / prop.estimated_value) * 100.0
                } else {
                    0.0
                };

                write!(html, r#"<section class="card" style="border-color:#00d4ff">
  <div class="card-header" style="color:#00d4ff">{label}</div>
  <div class="card-body">
    <div class="prop-row">
      <span class="prop-label">Valeur</span>
      <span class="prop-value">{value}</span>
    </div>
    <div class="prop-row">
      <span class="prop-label">CRD</span>
      <span class="prop-value" style="color:#ff9f43">-{crd}</span>
    </div>
    <div class="prop-separator"></div>
    <div class="prop-row">
      <span class="prop-label">Equity ({share}%)</span>
      <span class="prop-value" style="color:#00d4ff;font-size:14px">{equity}</span>
    </div>
    {progress}
    <div class="prop-row" style="margin-top:4px;font-size:10px;opacity:0.6">
      <span class="prop-label">Achat</span>
      <span class="prop-value">{purchase}</span>
    </div>
  </div>
</section>
"#,
                    label = prop.label.to_uppercase(),
                    value = format_money(prop.estimated_value, &currency_symbol),
                    crd = format_money(prop.crd, &currency_symbol),
                    share = (prop.share * 100.0).round() as i32,
                    equity = format_money(prop.equity, &currency_symbol),
                    progress = progress_bar_html(ownership_pct.min(100.0), "#00d4ff", false),
                    purchase = format_money(prop.purchase_price, &currency_symbol),
                ).unwrap();
            }

            // ─── 6. NET WORTH ───
            write!(html, r#"<section class="card" style="border-color:#00d4ff">
  <div class="card-header" style="color:#00d4ff">NET WORTH</div>
  <div class="card-body">
    <div class="nw-row">
      <span class="nw-label">Épargne</span>
      <span class="nw-value">{savings}</span>
    </div>
    <div class="nw-row">
      <span class="nw-label">Equity immo</span>
      <span class="nw-value" style="color:#00d4ff">{equity}</span>
    </div>
    <div class="nw-separator"></div>
    <div class="nw-row nw-total" style="color:#00d4ff">
      <span>TOTAL</span>
      <span>{total}</span>
    </div>
  </div>
</section>
"#,
                savings = format_money(net_worth.total_savings, &currency_symbol),
                equity = format_money(net_worth.total_equity, &currency_symbol),
                total = format_money(net_worth.total, &currency_symbol),
            ).unwrap();
        }

        write!(html, r#"</div>"#).unwrap(); // close .sections
    }

    // Footer
    write!(html, r#"
<div class="footer">MIS À JOUR : {updated_at}</div>
</body>
</html>"#,
        updated_at = updated_at,
    ).unwrap();

    // Write unified dashboard at root level
    let path = storage::unified_dashboard_path();
    fs::write(&path, &html).expect("Failed to write unified dashboard.html");

    // Also write to per-profile path for Siri Shortcut backward compat
    if !_triggered_by.is_empty() {
        let profile_path = storage::dashboard_file_path(_triggered_by);
        fs::write(&profile_path, &html).expect("Failed to write profile dashboard.html");
    }
}

/// Generate the HTML for a progress bar matching the app's ProgressBar component.
fn progress_bar_html(pct: f64, color: &str, milestones: bool) -> String {
    let mut s = String::new();
    write!(s, r#"<div class="progress"><div class="progress-fill" style="width:{pct:.1}%;background:{color}"></div>"#,
        pct = pct, color = color,
    ).unwrap();
    if milestones {
        write!(s, r#"<div class="progress-tick" style="left:25%"></div><div class="progress-tick" style="left:50%"></div><div class="progress-tick" style="left:75%"></div>"#).unwrap();
    }
    write!(s, r#"<span class="progress-label">{pct:.1}%</span></div>"#, pct = pct).unwrap();
    s
}

fn format_money(n: f64, symbol: &str) -> String {
    let abs = n.abs();
    let formatted = if abs >= 1000.0 {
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
        format!("-{}\u{202f}{}", formatted, symbol)
    } else {
        format!("{}\u{202f}{}", formatted, symbol)
    }
}

fn currency_to_symbol(code: &str) -> String {
    match code {
        "USD" => "$".into(),
        "GBP" => "£".into(),
        "CHF" => "CHF".into(),
        "JPY" => "¥".into(),
        _ => "€".into(),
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

fn format_duration(months: i32) -> String {
    if months >= 24 {
        let years = months / 12;
        let rem = months % 12;
        if rem > 0 {
            format!("{} an{} {} mois", years, if years > 1 { "s" } else { "" }, rem)
        } else {
            format!("{} an{}", years, if years > 1 { "s" } else { "" })
        }
    } else {
        format!("{} mois", months)
    }
}

/// Compute monthly CRD delta across all properties (for ultimate target pace).
fn compute_monthly_crd_delta(data: &storage::AppData) -> f64 {
    let mut total = 0.0;
    for prop in &data.properties {
        let mut updates: Vec<_> = data.property_updates.iter()
            .filter(|u| u.property_id == prop.id)
            .collect();
        updates.sort_by_key(|u| u.date);
        if updates.len() < 2 { continue; }
        let prev = &updates[updates.len() - 2];
        let last = &updates[updates.len() - 1];
        let crd_drop = prev.crd - last.crd;
        if crd_drop <= 0.0 { continue; }
        let months = (last.date.year() - prev.date.year()) * 12
            + (last.date.month() as i32 - prev.date.month() as i32);
        if months <= 0 { continue; }
        total += (crd_drop / months as f64) * prop.share;
    }
    total
}

/// Compute yearly checkpoint projections for ultimate target.
fn compute_yearly_checkpoints(
    current_nw: f64,
    monthly_avg: f64,
    target: f64,
    today: chrono::NaiveDate,
) -> Vec<(i32, f64)> {
    let current_year = today.year();
    let mut checkpoints = Vec::new();
    let mut accumulated = current_nw;
    for y in current_year..=(current_year + 20) {
        if accumulated >= target { break; }
        let months_in_year = if y == current_year { 12 - today.month() as i32 } else { 12 };
        accumulated += monthly_avg * months_in_year as f64;
        let capped = accumulated.min(target);
        checkpoints.push((y, capped));
        if accumulated >= target { break; }
    }
    checkpoints
}
