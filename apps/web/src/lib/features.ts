export const FEATURE_LABELS: Array<[string, string]> = [
  ['qrMenu', 'Digital menu & QR codes'],
  ['guestOrdering', 'Guest ordering & service requests'],
  ['kitchenDisplay', 'Kitchen display (KDS)'],
  ['pos', 'POS, billing & receipts'],
  ['hotel', 'Rooms, reservations & front desk'],
  ['housekeeping', 'Housekeeping & maintenance'],
  ['inventory', 'Inventory, recipes & stock alerts'],
  ['purchasing', 'Suppliers & purchase orders'],
  ['employees', 'Employees, shifts & attendance'],
  ['multiBranch', 'Multi-branch operations'],
  ['advancedAnalytics', 'Advanced reports & analytics'],
  ['aiInsights', 'AI insights & forecasting'],
  ['customIntegrations', 'Custom integrations & API'],
  ['prioritySupport', 'Priority support'],
];

export function featureLabel(key: string): string {
  return FEATURE_LABELS.find(([k]) => k === key)?.[1] ?? key.replace(/([A-Z])/g, ' $1').trim();
}
