// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { escribiendo } from '../app/control/Partida';

const campo = (tagName: string, type?: string) => ({ tagName, type, isContentEditable: false }) as unknown as EventTarget;

describe('escribiendo (cuándo se ignoran los atajos)', () => {
  it('sí en campos de texto, áreas de texto y selectores', () => {
    for (const t of ['text', 'search', 'number', 'email', 'password', 'url', undefined]) expect(escribiendo(campo('INPUT', t)), String(t)).toBe(true);
    expect(escribiendo(campo('TEXTAREA'))).toBe(true);
    expect(escribiendo(campo('SELECT'))).toBe(true);
  });
  it('no en deslizadores, casillas ni botones: V y las demás teclas siguen funcionando', () => {
    for (const t of ['range', 'checkbox', 'radio', 'button', 'submit']) expect(escribiendo(campo('INPUT', t)), t).toBe(false);
    expect(escribiendo(campo('BUTTON'))).toBe(false);
  });
  it('un elemento editable cuenta como campo de texto y sin foco no se ignora nada', () => {
    expect(escribiendo({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(escribiendo(null)).toBe(false);
  });
});
