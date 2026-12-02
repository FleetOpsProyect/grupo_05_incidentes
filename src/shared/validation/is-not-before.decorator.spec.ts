import { validate } from 'class-validator';
import { IsNotBefore } from './is-not-before.decorator';

class Range {
  from?: unknown;

  @IsNotBefore('from')
  to?: unknown;
}

async function check(from: unknown, to: unknown) {
  const range = Object.assign(new Range(), { from, to });
  const errors = await validate(range);
  return errors.flatMap((e) => Object.keys(e.constraints ?? {}));
}

describe('IsNotBefore', () => {
  it('acepta un fin posterior o igual al inicio', async () => {
    expect(await check('2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z')).toEqual(
      [],
    );
    expect(await check('2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')).toEqual(
      [],
    );
  });

  it('rechaza un fin anterior al inicio', async () => {
    expect(await check('2026-10-02T00:00:00Z', '2026-10-01T00:00:00Z')).toEqual(
      ['isNotBefore'],
    );
  });

  it('compara instantes aunque los offsets sean distintos', async () => {
    expect(
      await check('2026-10-01T10:00:00-05:00', '2026-10-01T14:00:00Z'),
    ).toEqual(['isNotBefore']);
    expect(
      await check('2026-10-01T10:00:00-05:00', '2026-10-01T15:00:00Z'),
    ).toEqual([]);
  });

  it.each([
    ['falta el inicio', undefined, '2026-10-01T00:00:00Z'],
    ['falta el fin', '2026-10-01T00:00:00Z', undefined],
    ['el inicio no es texto', 5, '2026-10-01T00:00:00Z'],
    ['el fin no es una fecha', '2026-10-01T00:00:00Z', 'mañana'],
    ['el inicio no es una fecha', 'ayer', '2026-10-01T00:00:00Z'],
  ])(
    'no opina si %s (lo reportan los otros validadores)',
    async (_n, from, to) => {
      expect(await check(from, to)).toEqual([]);
    },
  );
});
