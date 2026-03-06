export interface Profile {
  id: string;
  name: string;
  color: string;
}

export interface Account {
  id: string;
  label: string;
  initial_balance: number;
  target: number;
  color: string;
  target_history: Record<number, number>;
}

export interface Entry {
  id: string;
  account_id: string;
  date: string;
  contribution: number;
  balance: number;
}

export interface MonthlySnapshot {
  month: string;
  account_id: string;
  balance: number;
  total_contributions: number;
  capital_gain: number;
  progress_pct: number;
}

export interface AccountProjection {
  account_id: string;
  current_balance: number;
  target: number;
  monthly_avg_contribution: number;
  monthly_avg_gain: number;
  estimated_target_date: string | null;
  on_track: boolean;
}

export interface Projection {
  per_account: AccountProjection[];
  total_current: number;
  total_target: number;
  estimated_target_date: string | null;
}

export interface Property {
  id: string;
  label: string;
  purchase_price: number;
  share: number;
}

export interface PropertyUpdate {
  id: string;
  property_id: string;
  date: string;
  estimated_value: number;
  crd: number;
}

export interface PropertySummary {
  property_id: string;
  label: string;
  purchase_price: number;
  estimated_value: number;
  crd: number;
  share: number;
  equity: number;
}

export interface NetWorth {
  total_savings: number;
  total_equity: number;
  total: number;
  properties: PropertySummary[];
}

export interface BadgeUnlock {
  unlocked_at: string;
}

export interface UltimateTarget {
  amount: number;
  target_date: string | null;
}

export interface DashboardData {
  accounts: Account[];
  entries: Entry[];
  projection: Projection;
  snapshots: MonthlySnapshot[];
  properties: Property[];
  net_worth: NetWorth;
  ultimate_target: UltimateTarget | null;
  currency: string;
  badges: Record<string, BadgeUnlock>;
}
