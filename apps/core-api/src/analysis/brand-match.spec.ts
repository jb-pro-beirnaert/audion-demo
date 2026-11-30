import { brandKey, matchBrand } from './brand-match.js';

const brands = ['E.Leclerc', 'Bouygues Telecom', 'AFM-Téléthon', 'SFR', 'Lidl'].map((name) => ({
  name,
  key: brandKey(name),
}));

describe('matchBrand', () => {
  it('normalises spelling', () => {
    expect(brandKey('E.Leclerc')).toBe('eleclerc');
    expect(matchBrand({ brand: 'e. leclerc', knownBrand: null }, brands)?.name).toBe('E.Leclerc');
  });

  it('trusts the known brand picked by the analyst', () => {
    expect(matchBrand({ brand: 'Bouygues', knownBrand: 'Bouygues Telecom' }, brands)?.name).toBe('Bouygues Telecom');
  });

  it('matches a longer or shorter name of the same brand', () => {
    expect(matchBrand({ brand: 'Téléthon', knownBrand: null }, brands)?.name).toBe('AFM-Téléthon');
  });

  it('does not match short keys by containment', () => {
    expect(matchBrand({ brand: 'SFR Box', knownBrand: null }, brands)).toBeNull();
  });

  it('returns null for a new brand', () => {
    expect(matchBrand({ brand: 'Burger King', knownBrand: null }, brands)).toBeNull();
  });
});
