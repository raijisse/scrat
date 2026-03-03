use crate::aggregation::compute_monthly_snapshots;
use crate::net_worth::compute_net_worth;
use crate::projection::compute_projection;
use crate::storage;
use chrono::{Datelike, Local};
use std::fmt::Write;
use std::fs;

/// Generate a static HTML dashboard for all profiles.
/// Includes a JS check for the live server — if reachable, shows a banner to open the web app.
/// Falls back to static content for iOS Quick Look (no JS support).
pub fn refresh_dashboard(_triggered_by: &str) {
    let profiles_config = storage::load_profiles();
    let today = Local::now().date_naive();
    let updated_at = Local::now()
        .format("%d/%m/%Y %H:%M")
        .to_string()
        .to_uppercase();

    // Detect local IP for server check
    let server_ip = local_ip_address::local_ip()
        .map(|ip| ip.to_string())
        .unwrap_or_else(|_| "localhost".into());

    let mut html = String::new();

    write!(html, r#"<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<style>
  * {{ margin:0; padding:0; box-sizing:border-box; }}
  body {{
    font-family: 'SF Mono', 'Menlo', monospace;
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
  .profile-name {{
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 2px;
    padding: 10px 0 2px;
  }}
  .profile-divider {{
    border: none;
    border-top: 1px solid #2a2a4e;
    margin: 20px 0 12px;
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
  .ultimate {{
    border: 1px solid #2a2a4e;
    border-radius: 6px;
    background: #0f0f1a;
    padding: 14px 16px;
    margin-bottom: 12px;
  }}
  .ultimate-label {{
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 1.5px;
    color: #b388ff;
    margin-bottom: 6px;
  }}
  .ultimate-amount {{
    font-size: 18px;
    font-weight: 700;
    color: #b388ff;
  }}
  .ultimate-date {{
    font-size: 11px;
    color: #6a6a8a;
    margin-top: 4px;
  }}
  .badges {{
    border: 1px solid #1a1a2e;
    border-radius: 6px;
    background: #0f0f1a;
    padding: 14px 16px;
    margin-bottom: 12px;
  }}
  .badges-title {{
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 1.5px;
    color: #ffb300;
    margin-bottom: 10px;
  }}
  .badge {{
    display: inline-block;
    font-size: 10px;
    padding: 3px 8px;
    border-radius: 4px;
    margin: 2px 4px 2px 0;
  }}
  .badge-on {{
    background: #1a1a2e;
    color: #ffb300;
    border: 1px solid #ffb300;
  }}
  .badge-off {{
    background: transparent;
    color: #3a3a5a;
    border: 1px solid #1a1a2e;
  }}
  .streak {{
    font-size: 11px;
    font-weight: 600;
    color: #ffb300;
    margin-top: 8px;
  }}
  .footer {{
    text-align: center;
    font-size: 10px;
    color: #3a3a5a;
    margin-top: 16px;
    letter-spacing: 1px;
  }}
  .live-banner {{
    display: none;
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    background: #b388ff;
    color: #0a0a0f;
    text-align: center;
    padding: 14px 16px;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 1px;
    z-index: 100;
    text-decoration: none;
  }}
  .live-banner.show {{ display: block; }}
</style>
</head>
<body>
"#).unwrap();

    // App title
    write!(html, r#"<div class="header">
  <div class="header-title">ASCENT</div>
</div>
"#).unwrap();

    for (i, profile) in profiles_config.profiles.iter().enumerate() {
        let data = storage::load_data(&profile.id);
        let currency_symbol = currency_to_symbol(&data.currency);
        let projection = compute_projection(&data, today);
        let snapshots = compute_monthly_snapshots(&data);
        let net_worth = compute_net_worth(&data);

        let total_pct = if projection.total_target > 0.0 {
            (projection.total_current / projection.total_target) * 100.0
        } else {
            100.0
        };

        let on_track = projection
            .estimated_target_date
            .map(|d| d <= data.objective_deadline)
            .unwrap_or(false);

        let bar_color = if on_track { "#00ff9f" } else { "#ff9f43" };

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

        // Profile divider (between profiles, not before the first)
        if i > 0 {
            write!(html, r#"<hr class="profile-divider">"#).unwrap();
        }

        // Profile name header
        write!(html, r#"<div class="profile-name" style="color:{color}">{name}</div>
"#,
            color = profile.color,
            name = profile.name.to_uppercase(),
        ).unwrap();

        // Total summary
        write!(html, r#"<div class="header">
  <div class="header-balance">{current} <span class="header-target">/ {target}</span></div>
  <div class="progress"><div class="progress-fill" style="width:{pct:.1}%;background:{bar_color}"></div></div>
  <div class="header-projection">{target_info}</div>
</div>
"#,
            current = format_money(projection.total_current, &currency_symbol),
            target = format_money(projection.total_target, &currency_symbol),
            pct = total_pct.min(100.0),
            bar_color = bar_color,
            target_info = target_info,
        ).unwrap();

        // Account cards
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
<div class="card" style="border-top-color:{color}">
  <div class="card-label" style="color:{color}">{label}</div>
  <div class="card-balance" style="color:{color}">{balance}</div>
  <div class="card-target">/ {target}</div>
  <div class="progress"><div class="progress-fill" style="width:{pct:.1}%;background:{color}"></div></div>
  <div class="pct" style="color:{color}">{pct:.1}%</div>
  <div class="card-stats">
    <div><span class="stat-label">versé </span><span class="stat-value">+{contrib}</span></div>
    <div><span class="stat-label">±val </span><span class="stat-value {gain_class}">{gain_sign}{gain}</span></div>
  </div>
</div>"#,
                color = account.color,
                label = account.label.to_uppercase(),
                balance = format_money(ap.current_balance, &currency_symbol),
                target = format_money(ap.target, &currency_symbol),
                pct = pct.min(100.0),
                contrib = format_money(total_contrib, &currency_symbol),
                gain_class = gain_class,
                gain_sign = gain_sign,
                gain = format_money(total_gain, &currency_symbol),
            ).unwrap();
        }

        write!(html, r#"</div>"#).unwrap();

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

        if streak > 0 {
            write!(html, r#"<div class="streak">{streak} mois consécutif{s}</div>"#,
                streak = streak,
                s = if streak > 1 { "s" } else { "" },
            ).unwrap();
        }

        // Ultimate target
        if let Some(ut) = &data.ultimate_target {
            let ut_date_str = ut.target_date
                .map(|d| format_month_year(d))
                .unwrap_or_default();
            write!(html, r#"
<div class="ultimate">
  <div class="ultimate-label">OBJECTIF ULTIME</div>
  <div class="ultimate-amount">{amount}</div>{date_line}
  <div class="progress"><div class="progress-fill" style="width:{pct:.1}%;background:#b388ff"></div></div>
  <div class="pct" style="color:#b388ff">{pct:.1}%</div>
</div>"#,
                amount = format_money(ut.amount, &currency_symbol),
                date_line = if ut_date_str.is_empty() { String::new() }
                    else { format!(r#"<div class="ultimate-date">Horizon : {}</div>"#, ut_date_str) },
                pct = (projection.total_current / ut.amount * 100.0).min(100.0),
            ).unwrap();
        }

        // Badges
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
        write!(html, r#"
<div class="badges">
  <div class="badges-title">TROPHÉES ({unlocked}/{total})</div>"#,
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
</div>"#).unwrap();

        // Properties
        if !net_worth.properties.is_empty() {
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
  <div class="card-label" style="color:#4a9eff">{label}</div>
  <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:2px">
    <span style="color:#6a6a8a">Valeur</span>
    <span style="color:#e0e0f0;font-weight:600">{value}</span>
  </div>
  <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:2px">
    <span style="color:#6a6a8a">CRD</span>
    <span style="color:#ff9f43;font-weight:600">-{crd}</span>
  </div>
  <div style="border-top:1px solid #1a1a2e;margin:4px 0"></div>
  <div style="display:flex;justify-content:space-between;font-size:14px">
    <span style="color:#6a6a8a">Equity ({share}%)</span>
    <span style="color:#4a9eff;font-weight:700">{equity}</span>
  </div>
  <div class="progress"><div class="progress-fill" style="width:{own_pct:.1}%;background:#4a9eff"></div></div>
  <div class="pct" style="color:#4a9eff">{own_pct:.1}%</div>
</div>"#,
                    label = prop.label.to_uppercase(),
                    value = format_money(prop.estimated_value, &currency_symbol),
                    crd = format_money(prop.crd, &currency_symbol),
                    share = (prop.share * 100.0).round() as i32,
                    equity = format_money(prop.equity, &currency_symbol),
                    own_pct = ownership_pct.min(100.0),
                ).unwrap();
            }

            write!(html, r#"</div>"#).unwrap();

            // Net worth summary
            write!(html, r#"
<div class="header" style="margin-top:12px">
  <div class="header-title">NET WORTH</div>
  <div style="display:flex;justify-content:space-between;font-size:13px;margin-top:6px">
    <span style="color:#6a6a8a">Épargne</span>
    <span style="color:#e0e0f0;font-weight:600">{savings}</span>
  </div>
  <div style="display:flex;justify-content:space-between;font-size:13px;margin-top:4px">
    <span style="color:#6a6a8a">Equity immo</span>
    <span style="color:#4a9eff;font-weight:600">{equity}</span>
  </div>
  <div style="border-top:1px solid #1a1a2e;margin:6px 0"></div>
  <div style="display:flex;justify-content:space-between;font-size:16px">
    <span style="color:#e0e0f0;font-weight:700">TOTAL</span>
    <span style="color:#e0e0f0;font-weight:700">{total}</span>
  </div>
</div>"#,
                savings = format_money(net_worth.total_savings, &currency_symbol),
                equity = format_money(net_worth.total_equity, &currency_symbol),
                total = format_money(net_worth.total, &currency_symbol),
            ).unwrap();
        }
    }

    // Footer + live server banner + check script
    write!(html, r#"
<div class="footer">MIS À JOUR: {updated_at}</div>
<a id="live-banner" class="live-banner" href="http://{server_ip}:3001">▶ OUVRIR L'APP WEB</a>
<script>
(function() {{
  var url = "http://{server_ip}:3001";
  var img = new Image();
  var done = false;
  var timer = setTimeout(function() {{ done = true; }}, 3000);
  img.onload = img.onerror = function() {{
    if (done) return;
    done = true;
    clearTimeout(timer);
    document.getElementById("live-banner").classList.add("show");
  }};
  img.src = url + "/favicon.ico?_=" + Date.now();
}})();
</script>
</body>
</html>"#,
        updated_at = updated_at,
        server_ip = server_ip,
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
