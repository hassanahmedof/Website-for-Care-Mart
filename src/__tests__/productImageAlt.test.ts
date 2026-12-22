import { describe, it, expect } from 'vitest';
import { buildProductImageAlt } from '../lib/productImageAlt';

describe('buildProductImageAlt', () => {
  it('omits brand and category when brand and main category noun are already in name', () => {
    expect(
      buildProductImageAlt({
        name: 'Ozone So-Fit Baby Diaper Medium',
        brand: 'Ozone',
        category: 'Baby Diapers',
      })
    ).toBe('Ozone So-Fit Baby Diaper Medium');
  });

  it('appends brand and generic category when name only shares a generic word like Baby', () => {
    expect(
      buildProductImageAlt({
        name: 'Baby Lotion',
        brand: "Johnson's",
        category: 'Baby Care',
      })
    ).toBe("Baby Lotion by Johnson's – Baby Care");
  });

  it('appends brand but omits category when main non-generic noun matches singular/plural', () => {
    expect(
      buildProductImageAlt({
        name: 'Adult Diaper XL',
        brand: 'Golden Age',
        category: 'Adult Diapers',
      })
    ).toBe('Adult Diaper XL by Golden Age');
  });

  it('matches brand case-insensitively and ignores apostrophe differences', () => {
    expect(
      buildProductImageAlt({
        name: 'ozone comfort wipes 80s',
        brand: 'OZONE',
        category: 'Wet Wipes',
      })
    ).toBe('ozone comfort wipes 80s');

    expect(
      buildProductImageAlt({
        name: 'Johnsons Baby Powder 200g',
        brand: "Johnson's",
        category: 'Baby Care',
      })
    ).toBe('Johnsons Baby Powder 200g – Baby Care');
  });

  it('handles missing, null, or empty brand and category safely', () => {
    expect(
      buildProductImageAlt({
        name: 'Gentle Shampoo 250ml',
        brand: null,
        category: undefined,
      })
    ).toBe('Gentle Shampoo 250ml');

    expect(
      buildProductImageAlt({
        name: 'Gentle Shampoo 250ml',
        brand: '   ',
        category: '',
      })
    ).toBe('Gentle Shampoo 250ml');

    expect(
      buildProductImageAlt({
        name: 'Gentle Shampoo 250ml',
        brand: 'Sebamed',
        category: null,
      })
    ).toBe('Gentle Shampoo 250ml by Sebamed');
  });

  it('avoids duplicate category when full category phrase already appears in name', () => {
    expect(
      buildProductImageAlt({
        name: 'Baby Care Starter Kit',
        brand: 'PureSoft',
        category: 'Baby Care',
      })
    ).toBe('Baby Care Starter Kit by PureSoft');
  });

  it('normalizes extra whitespace across all fields', () => {
    expect(
      buildProductImageAlt({
        name: '  Baby   Lotion   200ml  ',
        brand: '  Johnson\t \nCare  ',
        category: '  Skin   Lotions ',
      })
    ).toBe('Baby Lotion 200ml by Johnson Care');
  });

  it('handles empty or null product name safely without dangling connectors', () => {
    expect(
      buildProductImageAlt({
        name: '',
        brand: 'Pampers',
        category: 'Baby Diapers',
      })
    ).toBe('Pampers – Baby Diapers');

    expect(
      buildProductImageAlt({
        name: '   ',
        brand: null,
        category: 'Hygiene Essentials',
      })
    ).toBe('Hygiene Essentials');

    expect(
      buildProductImageAlt({
        name: '',
        brand: '',
        category: '',
      })
    ).toBe('');

    expect(buildProductImageAlt(null)).toBe('');
  });

  it('does not repeat brand as category when brand and category match', () => {
    expect(
      buildProductImageAlt({
        name: 'Sensitive Soap Bar',
        brand: 'Dettol',
        category: 'dettol',
      })
    ).toBe('Sensitive Soap Bar by Dettol');
  });

  it('skips optional suffixes cleanly instead of chopping them mid-phrase near 125 chars', () => {
    const longName =
      'Ultra Soft Hypoallergenic Breathable Newborn Tape Diapers Jumbo Value Economy Pack with Wetness Indicator 96 Pieces';
    const result = buildProductImageAlt({
      name: longName,
      brand: 'SuperPremiumCareBrand',
      category: 'Newborn Baby Diapers',
    });

    expect(result).toBe(longName);
    expect(result.length).toBeLessThanOrEqual(125);
  });

  it('truncates very long product names at word boundaries within ~125 characters without cutting words', () => {
    const veryLongName =
      'Ultra Soft Hypoallergenic Breathable Newborn Tape Diapers Jumbo Value Economy Family Mega Pack with Wetness Indicator 96 Count Extra Long Description';
    const result = buildProductImageAlt({
      name: veryLongName,
      brand: 'Acme',
      category: 'Baby Diapers',
    });

    expect(result.length).toBeLessThanOrEqual(125);
    expect(veryLongName.startsWith(result)).toBe(true);
    expect(result).not.toMatch(/\s(by|–|-)$/i);
    expect(veryLongName.charAt(result.length)).toBe(' ');
  });
});
