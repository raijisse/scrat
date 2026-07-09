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
    let profiles_config = match storage::load_profiles() {
        Ok(c) => c,
        Err(e) => { eprintln!("Dashboard: failed to load profiles: {}", e); return; }
    };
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
<meta name="color-scheme" content="light dark">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700&display=swap" rel="stylesheet">
<style>
  :root {{
    --bg: #fafafb;
    --bg-card: #ffffff;
    --bg-soft: #f9fafb;
    --border: #e5e7eb;
    --text: #111827;
    --text-2: #6b7280;
    --text-3: #9ca3af;
    --violet: #7c3aed;
    --violet-deep: #6d28d9;
    --violet-soft: #faf5ff;
    --green: #10b981;
    --red: #ef4444;
    --orange: #f97316;
    --amber: #f59e0b;
    --gold: #7c3aed;
    --cyan: #06b6d4;
    --shadow: 0 1px 3px rgba(17, 24, 39, 0.04);
  }}
  @media (prefers-color-scheme: dark) {{
    :root {{
      --bg: #1a1a24;
      --bg-card: #22222e;
      --bg-soft: #1f1f2a;
      --border: #2e2e3e;
      --text: #dcdcea;
      --text-2: #9090a8;
      --text-3: #5a5a70;
      --violet: #a78bfa;
      --violet-deep: #8b5cf6;
      --violet-soft: rgba(167,139,250,0.10);
      --green: #4ade80;
      --red: #f87171;
      --orange: #fb923c;
      --amber: #fbbf24;
      --gold: #d4a843;
      --cyan: #22d3ee;
      --shadow: 0 1px 3px rgba(0,0,0,0.25);
    }}
  }}
  * {{ margin:0; padding:0; box-sizing:border-box; }}
  body {{
    font-family: 'JetBrains Mono', 'SF Mono', 'Menlo', monospace;
    background: var(--bg);
    color: var(--text);
    padding: 14px;
    font-size: 13px;
    line-height: 1.5;
    -webkit-text-size-adjust: 100%;
  }}
  .app-header {{
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--bg-card);
    box-shadow: var(--shadow);
    margin-bottom: 16px;
  }}
  .app-header::before {{
    content: "▲";
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 6px;
    background: linear-gradient(135deg, var(--violet) 0%, var(--violet-deep) 100%);
    color: #fff;
    font-size: 11px;
    font-weight: 700;
  }}
  .app-title {{
    font-size: 13px;
    font-weight: 700;
    color: var(--text);
    letter-spacing: 2px;
  }}
  .profile-divider {{
    border: none;
    border-top: 1px solid var(--border);
    margin: 24px 0 12px;
  }}
  .profile-name {{
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 1.8px;
    text-transform: uppercase;
    color: var(--text-3);
    padding: 4px 0 12px;
  }}
  .sections {{
    display: flex;
    flex-direction: column;
    gap: 12px;
  }}
  .card {{
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--bg-card);
    overflow: hidden;
    box-shadow: var(--shadow);
  }}
  .card-header {{
    padding: 10px 14px;
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 1.5px;
    text-transform: uppercase;
    border-bottom: 1px solid var(--border);
    color: var(--text-2);
  }}
  .card-body {{
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }}
  /* Progress bar */
  .progress {{
    position: relative;
    height: 8px;
    background: var(--bg-soft);
    border-radius: 4px;
    overflow: hidden;
  }}
  .progress-fill {{
    height: 100%;
    background: var(--violet);
    border-radius: 4px;
  }}
  .progress-tick {{
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--border);
    opacity: 0.6;
  }}
  .progress-label {{
    display: block;
    position: static;
    transform: none;
    font-size: 10px;
    font-weight: 700;
    color: var(--violet);
    text-align: right;
    margin-top: 4px;
  }}
  /* Balance line */
  .balance-line {{
    font-size: 22px;
    font-weight: 700;
    color: var(--text);
    letter-spacing: -0.5px;
    line-height: 1;
  }}
  .balance-sep {{ color: var(--text-3); font-size: 13px; font-weight: 500; }}
  .balance-target {{ color: var(--text-3); font-size: 13px; font-weight: 500; }}
  /* Stats row */
  .stats-row {{
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }}
  .projection-text {{
    font-size: 11px;
    font-weight: 500;
    color: var(--text-2);
  }}
  .streak-text {{
    font-size: 10px;
    font-weight: 700;
    color: var(--violet);
    background: var(--violet-soft);
    padding: 2px 8px;
    border-radius: 10px;
    white-space: nowrap;
  }}
  /* Detail rows */
  .detail-row {{
    display: flex;
    justify-content: space-between;
    font-size: 11px;
  }}
  .detail-label {{ color: var(--text-2); }}
  .detail-value {{ font-weight: 600; color: var(--text); }}
  .envelope-plafond {{ font-size: 11px; color: var(--text-2); margin-top: 2px; }}
  /* Ultimate target */
  .ultimate-countdown {{
    font-size: 11px;
    font-weight: 600;
    color: var(--violet);
  }}
  .ultimate-deadline {{
    margin-left: 8px;
    font-size: 10px;
    font-weight: 400;
    color: var(--text-3);
  }}
  .ultimate-pace {{
    font-size: 11px;
    color: var(--text-2);
  }}
  .checkpoints {{
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
    gap: 8px;
    margin-top: 4px;
  }}
  .checkpoint {{
    background: var(--bg-soft);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }}
  .checkpoint-year {{
    font-size: 9px;
    letter-spacing: 1.2px;
    text-transform: uppercase;
    color: var(--text-3);
    font-weight: 600;
  }}
  .checkpoint-value {{
    font-size: 12px;
    font-weight: 700;
    color: var(--text);
    letter-spacing: -0.2px;
  }}
  /* Property rows */
  .prop-row {{
    display: flex;
    justify-content: space-between;
    font-size: 11px;
  }}
  .prop-label {{ color: var(--text-2); }}
  .prop-value {{ font-weight: 600; color: var(--text); }}
  .prop-separator {{
    border-top: 1px solid var(--border);
    margin: 4px 0;
  }}
  /* Net worth */
  .nw-row {{
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    margin-bottom: 2px;
  }}
  .nw-label {{ color: var(--text-2); }}
  .nw-value {{ font-weight: 600; color: var(--text); }}
  .nw-separator {{
    border-top: 1px solid var(--border);
    margin: 6px 0;
  }}
  .nw-total {{
    font-size: 16px;
    font-weight: 700;
    color: var(--text);
    letter-spacing: -0.3px;
  }}
  /* Badges */
  .badges-row {{
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }}
  .badge {{
    display: inline-block;
    font-size: 10px;
    padding: 3px 10px;
    border-radius: 12px;
    font-weight: 600;
    letter-spacing: 0.3px;
  }}
  .badge-on {{
    background: var(--violet);
    color: #fff;
  }}
  .badge-off {{
    background: var(--bg-soft);
    color: var(--text-3);
    border: 1px solid var(--border);
  }}
  /* Footer */
  .footer {{
    text-align: center;
    font-size: 9px;
    color: var(--text-3);
    margin-top: 20px;
    letter-spacing: 1.5px;
    text-transform: uppercase;
  }}
  /* Semantic color classes (kept for backward compat with inline usage) */
  .c-green {{ color: var(--green); }}
  .c-red {{ color: var(--red); }}
  .c-orange {{ color: var(--orange); }}
  .c-gold {{ color: var(--gold); }}
  .c-cyan {{ color: var(--cyan); }}
  .c-amber {{ color: var(--amber); }}
</style>
</head>
<body>
"#).unwrap();

    // App header
    write!(html, r#"<div class="app-header">
  <span class="app-title">SCRAT</span>
</div>
"#).unwrap();

    // ─── COUPLE VIEW ───
    // When multiple profiles exist, show a combined overview card at the top.
    if profiles_config.profiles.len() > 1 {
        struct ProfileSummary {
            name: String,
            color: String,
            current_savings: f64,
            target_savings: f64,
            net_worth: f64,
            ultimate_target: Option<storage::UltimateTarget>,
        }
        let mut summaries = Vec::new();
        let mut combined_savings_current = 0.0;
        let mut combined_savings_target = 0.0;
        let mut combined_nw = 0.0;
        let mut combined_ut_amount = 0.0;
        let mut has_ultimate = false;
        // Use the currency from the first profile
        let couple_currency = match storage::load_data(&profiles_config.profiles[0].id) {
            Ok(d) => currency_to_symbol(&d.currency),
            Err(_) => "€".into(),
        };

        for profile in &profiles_config.profiles {
            let data = match storage::load_data(&profile.id) { Ok(d) => d, Err(_) => continue };
            let empty = std::collections::HashMap::new();
            let pv = all_portfolio_values.get(&profile.id).unwrap_or(&empty);
            let proj = compute_projection(&data, today, pv);
            let nw = compute_net_worth(&data, pv);
            combined_savings_current += proj.total_current;
            combined_savings_target += proj.total_target;
            combined_nw += nw.total;
            if let Some(ref ut) = data.ultimate_target {
                combined_ut_amount += ut.amount;
                has_ultimate = true;
            }
            summaries.push(ProfileSummary {
                name: profile.name.clone(),
                color: profile.color.clone(),
                current_savings: proj.total_current,
                target_savings: proj.total_target,
                net_worth: nw.total,
                ultimate_target: data.ultimate_target.clone(),
            });
        }

        let savings_pct = if combined_savings_target > 0.0 {
            (combined_savings_current / combined_savings_target * 100.0).min(100.0)
        } else { 100.0 };

        write!(html, r#"<div class="sections">
<section class="card" style="border-color:#8a8aa0">
  <div class="card-header" style="color:#e0e0f0">VUE COUPLE</div>
  <div class="card-body">
    <div style="font-size:10px;font-weight:600;letter-spacing:1px;color:#8a8aa0;margin-bottom:4px">ÉPARGNE</div>
    <div class="balance-line">
      <span style="color:#e0e0f0">{current}</span>
      <span class="balance-sep"> / </span>
      <span class="balance-target">{target}</span>
    </div>
    {progress}
"#,
            current = format_money(combined_savings_current, &couple_currency),
            target = format_money(combined_savings_target, &couple_currency),
            progress = progress_bar_html(savings_pct, "#e0e0f0", false),
        ).unwrap();

        for s in &summaries {
            let pct = if s.target_savings > 0.0 { (s.current_savings / s.target_savings * 100.0).min(100.0) } else { 100.0 };
            write!(html, r#"    <div class="detail-row" style="align-items:center;gap:8px;margin-top:4px">
      <span class="detail-label" style="color:{color};min-width:60px">{name}</span>
      <div style="flex:1">{progress}</div>
      <span class="detail-value" style="color:{color};white-space:nowrap">{current}</span>
    </div>
"#,
                color = s.color,
                name = escape_html(&s.name.to_uppercase()),
                progress = progress_bar_html(pct, &s.color, false),
                current = format_money(s.current_savings, &couple_currency),
            ).unwrap();
        }

        // Combined ultimate target / net worth
        if has_ultimate {
            let ut_pct = if combined_ut_amount > 0.0 {
                (combined_nw / combined_ut_amount * 100.0).min(100.0)
            } else { 100.0 };

            write!(html, r#"    <div style="font-size:10px;font-weight:600;letter-spacing:1px;color:#d4a843;margin:12px 0 4px">OBJECTIF LONG TERME</div>
    <div class="balance-line">
      <span class="c-gold">{current}</span>
      <span class="balance-sep"> / </span>
      <span class="balance-target">{target}</span>
    </div>
    {progress}
"#,
                current = format_money(combined_nw, &couple_currency),
                target = format_money(combined_ut_amount, &couple_currency),
                progress = progress_bar_html(ut_pct, "#d4a843", false),
            ).unwrap();

            for s in &summaries {
                let ut_amount = s.ultimate_target.as_ref().map(|u| u.amount).unwrap_or(0.0);
                if ut_amount <= 0.0 { continue; }
                let pct = (s.net_worth / ut_amount * 100.0).min(100.0);
                write!(html, r#"    <div class="detail-row" style="align-items:center;gap:8px;margin-top:4px">
      <span class="detail-label" style="color:{color};min-width:60px">{name}</span>
      <div style="flex:1">{progress}</div>
      <span class="detail-value" style="color:{color};white-space:nowrap">{current}</span>
    </div>
"#,
                    color = s.color,
                    name = escape_html(&s.name.to_uppercase()),
                    progress = progress_bar_html(pct, &s.color, false),
                    current = format_money(s.net_worth, &couple_currency),
                ).unwrap();
            }
        }

        write!(html, r#"  </div>
</section>
</div>
"#).unwrap();
    }

    for (i, profile) in profiles_config.profiles.iter().enumerate() {
        let data = match storage::load_data(&profile.id) { Ok(d) => d, Err(e) => { eprintln!("Dashboard: failed to load data for {}: {}", profile.id, e); continue; } };
        let currency_symbol = currency_to_symbol(&data.currency);
        let empty = std::collections::HashMap::new();
        let portfolio_values = all_portfolio_values.get(&profile.id).unwrap_or(&empty);
        let projection = compute_projection(&data, today, portfolio_values);
        let snapshots = compute_monthly_snapshots(&data);
        let net_worth = compute_net_worth(&data, portfolio_values);
        let envelope_summaries = crate::envelopes::compute_envelope_summaries(&data);

        // Profile divider (between profiles, not before the first)
        if i > 0 {
            write!(html, r#"<hr class="profile-divider">"#).unwrap();
        }

        // Profile name (only if multiple profiles)
        if profiles_config.profiles.len() > 1 {
            write!(html, r#"<div class="profile-name" style="color:{color}">{name}</div>
"#,
                color = profile.color,
                name = escape_html(&profile.name.to_uppercase()),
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

        // Countdown based on annual remaining gap and avg monthly growth
        let avg_monthly: f64 = projection.per_account.iter()
            .map(|a| a.monthly_avg_contribution + a.monthly_avg_gain)
            .sum();
        let annual_remaining = (total_target - total_current).max(0.0);
        let months_to_target = if avg_monthly > 0.0 {
            Some((annual_remaining / avg_monthly).ceil() as i32)
        } else { None };
        let remaining_months_in_year = 12 - today.month() as i32;
        let on_track = annual_remaining <= 0.0 || months_to_target.map(|m| m <= remaining_months_in_year).unwrap_or(false);
        let bar_color = if on_track { "#00ff9f" } else { "#ff9f43" };

        let countdown = if annual_remaining <= 0.0 {
            "Objectif atteint !".to_string()
        } else if let Some(m) = months_to_target {
            if m > 0 { format_duration(m) } else { "Objectif atteint !".to_string() }
        } else {
            String::new()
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

        let total_soy: f64 = data.accounts.iter()
            .map(|a| start_of_year_balance(a, &snapshots, today, &data.portfolio_snapshots, &data.positions))
            .sum();
        let annual_gap = total_target - total_soy;
        let annual_done = total_current - total_soy;
        let annual_pct = if annual_gap > 0.0 {
            (annual_done / annual_gap * 100.0).min(100.0)
        } else if total_current >= total_target { 100.0 } else { 0.0 };

        write!(html, r#"<section class="card" style="border-color:#00ff9f">
  <div class="card-header" style="color:#00ff9f">TOTAL ÉPARGNE</div>
  <div class="card-body">
    <div class="balance-line">
      <span class="c-green">{annual_sign}{annual_done}</span>
      <span class="balance-sep"> / </span>
      <span class="balance-target">{annual_gap} à faire</span>
    </div>
    {progress}
    <div style="font-size:11px;color:#8a8aa0">{current} / {target} ({total_pct:.0}%)</div>
"#,
            annual_sign = if annual_done >= 0.0 { "+" } else { "" },
            annual_done = format_money(annual_done, &currency_symbol),
            annual_gap = format_money(if annual_gap > 0.0 { annual_gap } else { 0.0 }, &currency_symbol),
            progress = progress_bar_html(annual_pct.max(0.0), bar_color, false),
            current = format_money(total_current, &currency_symbol),
            target = format_money(total_target, &currency_symbol),
            total_pct = total_pct,
        ).unwrap();

        // Task 5: Monthly summary
        if let Some(summary) = compute_monthly_summary(&snapshots, &data.accounts, total_target, &data.portfolio_snapshots, portfolio_values) {
            let gains_color = if summary.gains >= 0.0 { "#00ff9f" } else { "#ff5555" };
            let gains_sign = if summary.gains >= 0.0 { "+" } else { "" };
            let delta_color = if summary.delta_pct >= 0.0 { "#00ff9f" } else { "#ff9f43" };
            let delta_sign = if summary.delta_pct >= 0.0 { "+" } else { "" };
            let contrib_sign = if summary.contributions >= 0.0 { "+" } else { "" };
            write!(html, r#"    <div style="font-size:11px;font-weight:500;color:#8a8aa0;margin:4px 0;white-space:nowrap">
      {month} : {cs}{contrib} versés · <span style="color:{gc}">{gs}{gains}</span> gains · <span style="color:{dc}">{ds}{dp:.1}% vs mois préc.</span>
    </div>
"#,
                month = summary.month_name,
                cs = contrib_sign,
                contrib = format_money(summary.contributions.abs(), &currency_symbol),
                gc = gains_color,
                gs = gains_sign,
                gains = format_money(summary.gains.abs(), &currency_symbol),
                dc = delta_color,
                ds = delta_sign,
                dp = summary.delta_pct,
            ).unwrap();
        }

        // Task 6: Savings allocation bars
        {
            let categories: Vec<(&str, &str, &str)> = vec![
                ("safe", "Sécurisé", "#00ff9f"),
                ("market", "Marchés", "#00d4ff"),
                ("retirement", "Retraite", "#b388ff"),
            ];

            let mut cat_totals: std::collections::HashMap<&str, f64> = std::collections::HashMap::new();
            for ap in &projection.per_account {
                let account = data.accounts.iter().find(|a| a.id == ap.account_id);
                let cat = account.map(|a| a.envelope_type.category()).unwrap_or("safe");
                *cat_totals.entry(cat).or_insert(0.0) += ap.current_balance;
            }
            let grand_total: f64 = cat_totals.values().sum();

            let active: Vec<_> = categories.iter().filter(|(k, _, _)| cat_totals.get(k).copied().unwrap_or(0.0) > 0.0).collect();

            if grand_total > 0.0 && active.len() > 1 {
                write!(html, r#"    <div style="display:flex;flex-direction:column;gap:3px;margin:6px 0 4px">"#).unwrap();
                for (key, label, color) in &active {
                    let amount = cat_totals.get(key).copied().unwrap_or(0.0);
                    let pct = (amount / grand_total) * 100.0;
                    write!(html, r#"
      <div style="display:flex;align-items:center;gap:6px;font-size:10px">
        <span style="color:{color};min-width:55px;font-weight:600">{label}</span>
        <div style="flex:1;height:6px;background:#0a0a0f;border:1px solid #1a1a2e;border-radius:3px;overflow:hidden">
          <div style="height:100%;width:{pct:.1}%;background:{color};opacity:0.7;border-radius:3px"></div>
        </div>
        <span style="min-width:28px;text-align:right;font-weight:600;color:#e0e0f0">{pct:.0}%</span>
        <span style="min-width:60px;text-align:right;color:#8a8aa0">{amount}</span>
      </div>"#,
                        color = color,
                        label = label,
                        pct = pct,
                        amount = format_money(amount, &currency_symbol),
                    ).unwrap();
                }
                write!(html, r#"
    </div>"#).unwrap();
            }
        }

        // Task 7: Cumulative SVG sparkline
        let sparkline = cumulative_sparkline_svg(&snapshots, &data.accounts, 200.0, 30.0);
        if !sparkline.is_empty() {
            write!(html, "    {}\n", sparkline).unwrap();
        }

        write!(html, r#"    <div class="stats-row">
      <div class="projection-text">"#).unwrap();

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

            let soy = start_of_year_balance(account, &snapshots, today, &data.portfolio_snapshots, &data.positions);
            let acct_annual_gap = ap.target - soy;
            let acct_annual_done = ap.current_balance - soy;
            let acct_annual_pct = if acct_annual_gap > 0.0 {
                (acct_annual_done / acct_annual_gap * 100.0).min(100.0)
            } else if ap.current_balance >= ap.target { 100.0 } else { 0.0 };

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
            let gain_pct_str = match account.total_deposits {
                Some(td) if td > 0.0 => {
                    let pct = total_gains / td * 100.0;
                    let sign = if pct >= 0.0 { "+" } else { "" };
                    format!(" ({}{:.1}%)", sign, pct)
                }
                _ => String::new(),
            };

            write!(html, r#"<section class="card" style="border-color:{color}">
  <div class="card-header" style="color:{color}">{label}</div>
  <div class="card-body">
    <div class="balance-line">
      <span style="color:{color}">{annual_sign}{annual_done}</span>
      <span class="balance-sep"> / </span>
      <span class="balance-target">{annual_gap} à faire</span>
    </div>
    {progress}
    <div style="font-size:11px;color:#8a8aa0">{balance} / {target} ({pct:.0}%)</div>
"#,
                color = account.color,
                label = escape_html(&account.label.to_uppercase()),
                annual_sign = if acct_annual_done >= 0.0 { "+" } else { "" },
                annual_done = format_money(acct_annual_done, &currency_symbol),
                annual_gap = format_money(if acct_annual_gap > 0.0 { acct_annual_gap } else { 0.0 }, &currency_symbol),
                progress = progress_bar_html(acct_annual_pct.max(0.0).min(100.0), &account.color, true),
                balance = format_money(ap.current_balance, &currency_symbol),
                target = format_money(ap.target, &currency_symbol),
                pct = pct,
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
      <span class="detail-value" style="color:{gain_color}">{gain_sign}{gain}{gain_pct}</span>
    </div>
"#,
                contrib = format_money(total_contrib, &currency_symbol),
                gain_color = gain_color,
                gain_sign = gain_sign,
                gain = format_money(total_gains, &currency_symbol),
                gain_pct = gain_pct_str,
            ).unwrap();

            if let Some(env_summary) = envelope_summaries.iter().find(|s| s.account_id == account.id) {
                if let Some(plafond_line) = envelope_plafond_line(env_summary, &currency_symbol) {
                    write!(html, "{}", plafond_line).unwrap();
                }
            }

            write!(html, "  </div>\n</section>\n").unwrap();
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
                    label = escape_html(&prop.label.to_uppercase()),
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
fn start_of_year_balance(
    account: &storage::Account,
    snapshots: &[crate::aggregation::MonthlySnapshot],
    today: chrono::NaiveDate,
    portfolio_snapshots: &std::collections::HashMap<String, f64>,
    _positions: &[storage::Position],
) -> f64 {
    let prev_dec = format!("{}-12", today.year() - 1);
    let cash = snapshots.iter()
        .filter(|s| s.account_id == account.id && s.month.as_str() <= prev_dec.as_str())
        .max_by(|a, b| a.month.cmp(&b.month))
        .map(|s| s.balance)
        .unwrap_or(account.initial_balance);
    // Add portfolio value at end of previous year (snapshot only; never cost basis to avoid double-counting)
    let portfolio_key = format!("{}_{}", prev_dec, account.id);
    let portfolio = portfolio_snapshots.get(&portfolio_key).copied().unwrap_or(0.0);
    cash + portfolio
}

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

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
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

fn envelope_plafond_line(summary: &crate::envelopes::EnvelopeSummary, currency_symbol: &str) -> Option<String> {
    summary.plafond?;
    Some(format!(
        "    <div class=\"envelope-plafond\">{} · plafond : reste {}</div>\n",
        summary.label,
        format_money(summary.remaining, currency_symbol),
    ))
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

struct MonthlySummary {
    month_name: String,
    contributions: f64,
    gains: f64,
    delta_pct: f64,
}

fn compute_monthly_summary(
    snapshots: &[crate::aggregation::MonthlySnapshot],
    accounts: &[crate::storage::Account],
    total_target: f64,
    portfolio_snapshots: &std::collections::HashMap<String, f64>,
    live_portfolio_values: &std::collections::HashMap<String, f64>,
) -> Option<MonthlySummary> {
    let mut months: Vec<String> = snapshots.iter().map(|s| s.month.clone()).collect();
    months.sort();
    months.dedup();
    if months.len() < 2 { return None; }

    let current_month = &months[months.len() - 1];
    let prev_month = &months[months.len() - 2];

    let current_snaps: Vec<_> = snapshots.iter().filter(|s| &s.month == current_month).collect();

    let contributions: f64 = current_snaps.iter().map(|s| s.total_contributions).sum();
    let gains: f64 = accounts.iter().filter_map(|account| {
        // Skip accounts without a snapshot this month (matches existing behaviour).
        let cur = snapshots.iter().find(|s| s.account_id == account.id && &s.month == current_month)?;
        let cash_prev = snapshots.iter()
            .filter(|s| s.account_id == account.id && s.month.as_str() <= prev_month.as_str())
            .max_by(|a, b| a.month.cmp(&b.month))
            .map(|s| s.balance)
            .unwrap_or(account.initial_balance);
        let portfolio_now = live_portfolio_values.get(&account.id).copied().unwrap_or(0.0);
        let portfolio_prev = portfolio_snapshots
            .get(&format!("{}_{}", prev_month, account.id))
            .copied()
            .unwrap_or(0.0);
        Some((cur.balance + portfolio_now) - (cash_prev + portfolio_prev) - cur.total_contributions)
    }).sum();

    let total_at_month = |up_to: &str, is_current: bool| -> f64 {
        accounts.iter().map(|account| {
            let cash = snapshots.iter()
                .filter(|s| s.account_id == account.id && s.month.as_str() <= up_to)
                .max_by(|a, b| a.month.cmp(&b.month))
                .map(|s| s.balance)
                .unwrap_or(account.initial_balance);
            let portfolio = if is_current {
                live_portfolio_values.get(&account.id).copied().unwrap_or(0.0)
            } else {
                let key = format!("{}_{}", up_to, account.id);
                portfolio_snapshots.get(&key).copied().unwrap_or(0.0)
            };
            cash + portfolio
        }).sum()
    };

    let current_total = total_at_month(current_month, true);
    let prev_total = total_at_month(prev_month, false);

    let current_pct = if total_target > 0.0 { (current_total / total_target) * 100.0 } else { 100.0 };
    let prev_pct = if total_target > 0.0 { (prev_total / total_target) * 100.0 } else { 100.0 };
    let delta_pct = current_pct - prev_pct;

    let month_names = [
        "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
        "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre",
    ];
    let m: usize = current_month[5..7].parse().unwrap_or(1);
    let month_name = month_names[m - 1].to_string();

    Some(MonthlySummary { month_name, contributions, gains, delta_pct })
}

fn cumulative_sparkline_svg(
    snapshots: &[crate::aggregation::MonthlySnapshot],
    accounts: &[crate::storage::Account],
    width: f64,
    height: f64,
) -> String {
    let mut months: Vec<String> = snapshots.iter().map(|s| s.month.clone()).collect();
    months.sort();
    months.dedup();
    if months.len() < 2 { return String::new(); }

    let mut totals: Vec<f64> = Vec::new();
    let mut last_known: std::collections::HashMap<&str, f64> = accounts.iter()
        .map(|a| (a.id.as_str(), a.initial_balance))
        .collect();

    for month in &months {
        let mut total = 0.0;
        for account in accounts {
            let snap = snapshots.iter().find(|s| &s.month == month && s.account_id == account.id);
            let balance = snap.map(|s| s.balance).unwrap_or(*last_known.get(account.id.as_str()).unwrap_or(&0.0));
            if let Some(s) = snap { last_known.insert(&account.id, s.balance); }
            total += balance;
        }
        totals.push(total);
    }

    let min_val = totals.iter().cloned().fold(f64::INFINITY, f64::min);
    let max_val = totals.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let range = max_val - min_val;
    if range <= 0.0 { return String::new(); }

    let padding = 2.0;
    let draw_w = width - padding * 2.0;
    let draw_h = height - padding * 2.0;

    let points: Vec<String> = totals.iter().enumerate().map(|(i, v)| {
        let x = padding + (i as f64 / (totals.len() - 1) as f64) * draw_w;
        let y = padding + draw_h - ((v - min_val) / range) * draw_h;
        format!("{:.1},{:.1}", x, y)
    }).collect();

    format!(
        "<svg width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\" style=\"display:block;margin:6px 0\">\n  <polyline points=\"{pts}\" fill=\"none\" stroke=\"#00ff9f\" stroke-width=\"1.5\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>\n</svg>",
        w = width, h = height, pts = points.join(" "),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::aggregation::MonthlySnapshot;
    use crate::storage::Account;
    use std::collections::HashMap;

    fn snap(account_id: &str, month: &str, balance: f64, contributions: f64) -> MonthlySnapshot {
        MonthlySnapshot {
            month: month.to_string(),
            account_id: account_id.to_string(),
            balance,
            total_contributions: contributions,
            capital_gain: 0.0,
            progress_pct: 0.0,
        }
    }

    fn acct(id: &str, initial_balance: f64) -> Account {
        Account {
            id: id.to_string(),
            label: id.to_string(),
            initial_balance,
            target: 0.0,
            color: "000000".to_string(),
            target_history: Default::default(),
            total_deposits: None,
            envelope_type: crate::storage::EnvelopeType::Other,
            opening_date: None,
            needs_typing: false,
            legacy_category: None,
            asset_class: None,
            modified_at: chrono::DateTime::<chrono::Utc>::from_timestamp(0, 0).unwrap(),
        }
    }

    #[test]
    fn monthly_gains_use_portfolio_value_for_position_accounts() {
        // PEA: cash 2250 -> 691 (-1559), deposit +425; portfolio 12338 (April) -> 14000 (live).
        // Expected gain ≈ (691 + 14000) - (2250 + 12338) - 425 = -322.
        let snapshots = vec![
            snap("pea", "2026-04", 2250.0, 0.0),
            snap("pea", "2026-05", 691.0, 425.0),
        ];
        let accounts = vec![acct("pea", 0.0)];
        let mut portfolio_snapshots = HashMap::new();
        portfolio_snapshots.insert("2026-04_pea".to_string(), 12338.0);
        let mut live = HashMap::new();
        live.insert("pea".to_string(), 14000.0);

        let summary = compute_monthly_summary(&snapshots, &accounts, 0.0, &portfolio_snapshots, &live)
            .expect("summary should be Some when 2+ months exist");

        assert!((summary.gains - (-322.0)).abs() < 0.01, "gains was {}", summary.gains);
    }

    fn livret_a_summary(remaining: f64) -> crate::envelopes::EnvelopeSummary {
        crate::envelopes::EnvelopeSummary {
            account_id: "la".to_string(),
            envelope_type: crate::storage::EnvelopeType::LivretA,
            label: "Livret A".to_string(),
            plafond: Some(22950.0),
            basis: Some(crate::envelopes::Basis::Balance),
            basis_amount: 22950.0 - remaining,
            remaining,
            pct: ((22950.0 - remaining) / 22950.0 * 100.0).clamp(0.0, 100.0),
            near_limit: false,
        }
    }

    fn other_summary() -> crate::envelopes::EnvelopeSummary {
        crate::envelopes::EnvelopeSummary {
            account_id: "per".to_string(),
            envelope_type: crate::storage::EnvelopeType::Per,
            label: "PER".to_string(),
            plafond: None,
            basis: None,
            basis_amount: 0.0,
            remaining: 0.0,
            pct: 0.0,
            near_limit: false,
        }
    }

    #[test]
    fn envelope_plafond_line_livret_a_yields_plafond_text() {
        let summary = livret_a_summary(4500.0);
        let line = envelope_plafond_line(&summary, "€").expect("Livret A should produce a plafond line");
        assert!(line.contains("plafond : reste"), "expected 'plafond : reste' in: {line}");
        assert!(line.contains("Livret A"), "expected label in: {line}");
        assert!(line.contains("4\u{202f}500"), "expected formatted amount in: {line}");
        assert!(line.contains("envelope-plafond"), "expected CSS class in: {line}");
    }

    #[test]
    fn envelope_plafond_line_per_yields_none() {
        let summary = other_summary();
        assert!(
            envelope_plafond_line(&summary, "€").is_none(),
            "PER (no plafond) should yield None"
        );
    }
}
