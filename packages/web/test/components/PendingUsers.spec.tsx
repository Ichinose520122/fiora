/** @jest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import PendingUsers from '../../src/modules/Sidebar/PendingUsers';
import fetch from '../../src/utils/fetch';

jest.mock('../../src/utils/fetch', () => jest.fn());
jest.mock('../../src/components/Message', () => ({ success: jest.fn() }));

it('asks for confirmation and refreshes the pending list after approval', async () => {
    const user = {
        _id: 'visitor-id',
        username: '访客甲',
        createTime: '2026-01-01',
    };
    const page = { page: 1, pages: 1, users: [user], total: 1 };
    (fetch as jest.Mock)
        .mockResolvedValueOnce([null, page])
        .mockResolvedValueOnce([null, { userId: user._id }])
        .mockResolvedValueOnce([null, { ...page, users: [], total: 0 }]);
    const confirm = jest
        .spyOn(window, 'confirm')
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(true);
    try {
        render(<PendingUsers />);
        const button = await screen.findByText('通过认证');
        fireEvent.click(button);
        expect(fetch).toHaveBeenCalledTimes(1);
        fireEvent.click(button);
        await screen.findByText('没有符合条件的待认证账号');
        expect(fetch).toHaveBeenNthCalledWith(2, 'approveTemporaryUser', {
            userId: user._id,
        });
        expect(screen.queryByText(user.username)).toBeNull();
    } finally {
        confirm.mockRestore();
    }
});
