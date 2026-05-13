import { ExecutionContext } from '@nestjs/common';
import { currentUserFactory } from './current-user.decorator';
import { UserRole } from '../../modules/users/entities/user.entity';

describe('currentUserFactory', () => {
  const ctx = (request: any): ExecutionContext =>
    ({
      switchToHttp: () => ({ getRequest: () => request }),
    }) as ExecutionContext;

  it('regresa undefined si no hay user en request', () => {
    expect(currentUserFactory(undefined, ctx({}))).toBeUndefined();
  });

  it('regresa el user completo si data es undefined', () => {
    const user = { id: '1', email: 'a@b.com', role: UserRole.ADMIN };
    expect(currentUserFactory(undefined, ctx({ user }))).toEqual(user);
  });

  it('regresa el campo cuando data se provee', () => {
    const user = { id: '1', email: 'a@b.com', role: UserRole.ADMIN };
    expect(currentUserFactory('email', ctx({ user }))).toBe('a@b.com');
  });
});
