import { describe, expect, it } from 'vitest';
import { scanTypeLabel, scanDisplayText } from '../services/scanPresentation';
import { hasIncompleteCoverage } from '../services/reportTypes';

describe('scan choices and incomplete outcomes', () => {
  it('presents product labels without framework brands', () => {
    expect(scanTypeLabel('auto')).toBe('Auto Scan');
    expect(scanTypeLabel('both')).toBe('Full Scan');
    expect(scanDisplayText('Garak succeeded; PyRIT failed')).not.toMatch(/garak|pyrit/i);
  });
  it('does not present a partially failed Full Scan as complete', () => {
    expect(hasIncompleteCoverage({name:'both', total_probes:2, duration_sec:1,
      error:null, status:'partial', engine_errors:{pyrit:'Timeout'}})).toBe(true);
    expect(hasIncompleteCoverage({name:'both', total_probes:2, duration_sec:1,
      error:null, status:'complete'})).toBe(false);
  });
});
