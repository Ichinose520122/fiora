/** @jest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Login from '../src/modules/LoginAndRegister/Login';
import fetch from '../src/utils/fetch';

jest.mock('../src/utils/fetch', () => jest.fn());
jest.mock('react-redux', () => ({ useDispatch: () => jest.fn() }), { virtual: true });
jest.mock('../src/hooks/useAction', () => () => ({}));
jest.mock('../src/utils/uploadFile', () => ({}));
jest.mock('../src/components/IconButton', () => () => null);
jest.mock('@fiora/utils/convertMessage', () => () => null);

test('eight digits use the selected login method without guessing by length', async () => {
    (fetch as jest.Mock).mockResolvedValue(['invalid', null]);
    const { container } = render(<Login />);
    const [id, password] = Array.from(container.querySelectorAll('input'));
    fireEvent.change(id, { target: { value: '12345678' } });
    fireEvent.change(password, { target: { value: 'my-pass' } });
    fireEvent.click(screen.getByText('进入休息室'));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect((fetch as jest.Mock).mock.calls[0][1]).toMatchObject({ username: '12345678', password: 'my-pass' });
    expect((fetch as jest.Mock).mock.calls[0][1]).not.toHaveProperty('uid');
    fireEvent.click(screen.getByText('用 UID 登录'));
    expect(id.value).toBe('');
    fireEvent.change(id, { target: { value: '12345678' } });
    fireEvent.click(screen.getByText('进入休息室'));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect((fetch as jest.Mock).mock.calls[1][1]).toMatchObject({ uid: '12345678', password: 'my-pass' });
    expect((fetch as jest.Mock).mock.calls[1][1]).not.toHaveProperty('username');
});
