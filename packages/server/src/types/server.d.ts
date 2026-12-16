declare interface Context<T> {
    data: T;
    socket: {
        id: string;
        ip: string;
        user: string;
        isAdmin: boolean;
        temporaryGroup?: string;
        tokenVersion: number;
        invalidateSessions: (userId: string) => void;
        join: (room: string) => void;
        leave: (room: string) => void;
        emit: (target: string[] | string, event: string, data: any) => void;
    };
}

declare interface RouteHandler {
    (ctx: Context<any>): string | any;
}

declare type Routes = Record<string, RouteHandler | null>;

declare type MiddlewareArgs = Array<any>;

declare type MiddlewareNext = () => void;

declare interface SendMessageData {
    requestId?: string;
    /** 消息目标 */
    to: string;
    /** 消息类型 */
    type: string;
    /** 消息内容 */
    content: string;
}
