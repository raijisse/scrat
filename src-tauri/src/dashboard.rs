use crate::aggregation::compute_monthly_snapshots;
use crate::projection::compute_projection;
use crate::storage;
use chrono::Local;
use std::fmt::Write;
use std::fs;

/// Generate a formatted dashboard.txt for iOS Shortcut consumption.
pub fn refresh_dashboard() {
    let data = storage::load_data();
    let today = Local::now().date_naive();
    let projection = compute_projection(&data, today);
    let snapshots = compute_monthly_snapshots(&data);

    let mut out = String::new();

    // Header
    let pct = if projection.total_target > 0.0 {
        (projection.total_current / projection.total_target) * 100.0
    } else {
        100.0
    };

    let target_info = match projection.estimated_target_date {
        Some(d) if d <= data.objective_deadline => format!(
            "Target: {} ✓",
            d.format("%b %Y")
        ),
        Some(d) => format!(
            "Target: {} ⚠",
            d.format("%b %Y")
        ),
        None => "Pas assez de données".into(),
    };

    writeln!(out, "╔═══ FINANCIAL PLANNER ════════════════════╗").unwrap();
    writeln!(
        out,
        "║  {:>7} / {:>7}             {:>5.1}%  ║",
        format_euro_compact(projection.total_current),
        format_euro_compact(projection.total_target),
        pct
    )
    .unwrap();
    writeln!(out, "║  {:<38} ║", target_info).unwrap();
    writeln!(out, "╠══════════════════════════════════════════╣").unwrap();

    // Per-account lines
    for ap in &projection.per_account {
        let account = data.accounts.iter().find(|a| a.id == ap.account_id).unwrap();
        let account_pct = if ap.target > 0.0 {
            (ap.current_balance / ap.target) * 100.0
        } else {
            100.0
        };

        let bar = progress_bar(account_pct, 12);

        // Contributions and gains for this account
        let acct_snaps: Vec<_> = snapshots.iter().filter(|s| s.account_id == ap.account_id).collect();
        let total_contrib: f64 = acct_snaps.iter().map(|s| s.total_contributions).sum();
        let total_gain: f64 = acct_snaps.iter().map(|s| s.capital_gain).sum();

        writeln!(
            out,
            "║  {:<10} {:>7} / {:>7} {} {:>5.1}% ║",
            account.label,
            format_euro_compact(ap.current_balance),
            format_euro_compact(ap.target),
            bar,
            account_pct,
        )
        .unwrap();

        if total_contrib > 0.0 || total_gain.abs() > 0.01 {
            let gain_sign = if total_gain >= 0.0 { "+" } else { "" };
            writeln!(
                out,
                "║             +{} versé  {} plus-value  ║",
                format_euro_compact(total_contrib),
                format!("{}{}", gain_sign, format_euro_compact(total_gain)),
            )
            .unwrap();
        }
    }

    writeln!(out, "╚══════════════════════════════════════════╝").unwrap();
    writeln!(
        out,
        "Mis à jour: {}",
        Local::now().format("%d/%m/%Y %H:%M")
    )
    .unwrap();

    // Write to iCloud Drive
    let path = storage::dashboard_file_path();
    fs::write(&path, out).expect("Failed to write dashboard.txt");
}

fn progress_bar(pct: f64, width: usize) -> String {
    let filled = ((pct / 100.0) * width as f64).round() as usize;
    let filled = filled.min(width);
    let empty = width - filled;
    format!("{}{}", "█".repeat(filled), "░".repeat(empty))
}

fn format_euro_compact(n: f64) -> String {
    let abs = n.abs();
    if abs >= 1000.0 {
        let k = abs / 1000.0;
        if n < 0.0 {
            format!("-{}k€", format_k(k))
        } else {
            format!("{}k€", format_k(k))
        }
    } else {
        format!("{}€", n as i64)
    }
}

fn format_k(k: f64) -> String {
    if (k - k.round()).abs() < 0.05 {
        format!("{:.0}", k)
    } else {
        format!("{:.1}", k)
    }
}
