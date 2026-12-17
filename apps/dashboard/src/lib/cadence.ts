import pluralize from 'pluralize';

export function everyLabel(minutes: number) {
  if (minutes < 60) return 'Every ' + minutes + ' min';
  if (minutes === 60) return 'Every hour';
  if (minutes === 10080) return 'Weekly at 9 AM';
  if (minutes === 1440) return 'Daily at 9 AM';
  return 'Every ' + pluralize('hour', minutes / 60, true);
}
