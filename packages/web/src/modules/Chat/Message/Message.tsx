import { retryPendingMessage } from '../../../utils/pendingSend';
import React, { Component, createRef } from 'react';
import pureRender from 'pure-render-decorator';
import { connect } from 'react-redux';

import Time from '@fiora/utils/time';
import { getRandomColor, getPerRandomColor } from '@fiora/utils/getRandomColor';
import client from '@fiora/config/client';
import { TagStyle } from '@fiora/utils/tagStyle';
import Style from './Message.less';
import Avatar from '../../../components/Avatar';
import TextMessage from './TextMessage';
import { ShowUserOrGroupInfoContext } from '../../../context';
import ImageMessage from './ImageMessage';
import CodeMessage from './CodeMessage';
import UrlMessage from './UrlMessage';
import InviteMessageV2 from './InviteMessageV2';
import SystemMessage from './SystemMessage';
import WatchMessage from './WatchMessage';
import store from '../../../state/store';
import { ActionTypes, DeleteMessagePayload } from '../../../state/action';
import { deleteMessage } from '../../../service';
import IconButton from '../../../components/IconButton';
import { State } from '../../../state/reducer';
import Tooltip from '../../../components/Tooltip';
import themes from '../../../themes';
import FileMessage from './FileMessage';
import UserTag from '../../../components/UserTag';

const { dispatch } = store;

interface MessageProps {
    id: string;
    linkmanId: string;
    isSelf: boolean;
    userId: string;
    avatar: string;
    username: string;
    originUsername: string;
    tag: string;
    tagStyle?: TagStyle;
    time: string;
    type: string;
    content: string;
    failed?: boolean;
    sendError?: string;
    loading: boolean;
    percent: number;
    shouldScroll: boolean;
    tagColorMode: string;
    isAdmin?: boolean;
}

interface MessageState {
    showButtonList: boolean;
}

/**
 * Message组件用hooks实现有些问题
 * 功能上要求Message组件渲染后触发滚动, 实测中发现在useEffect中触发滚动会比在componentDidMount中晚
 * 具体表现就是会先看到历史消息, 然后一闪而过再滚动到合适的位置
 */
@pureRender
class Message extends Component<MessageProps, MessageState> {
    $container = createRef<HTMLDivElement>();

    constructor(props: MessageProps) {
        super(props);
        this.state = {
            showButtonList: false,
        };
    }

    componentDidMount() {
        const { shouldScroll } = this.props;
        if (shouldScroll) {
            // @ts-ignore
            this.$container.current.scrollIntoView();
        }
    }

    handleMouseEnter = () => {
        const { isAdmin, isSelf, type } = this.props;
        if (type === 'system') {
            return;
        }
        if (isAdmin || (!client.disableDeleteMessage && isSelf)) {
            this.setState({ showButtonList: true });
        }
    };

    handleMouseLeave = () => {
        const { isAdmin, isSelf } = this.props;
        if (isAdmin || (!client.disableDeleteMessage && isSelf)) {
            this.setState({ showButtonList: false });
        }
    };

    /**
     * 管理员撤回消息
     */
    handleDeleteMessage = async () => {
        const { id, linkmanId, loading, isAdmin } = this.props;
        if (loading || this.props.failed) {
            dispatch({
                type: ActionTypes.DeleteMessage,
                payload: {
                    linkmanId,
                    messageId: id,
                    shouldDelete: true,
                } as DeleteMessagePayload,
            });
            return;
        }

        const isSuccess = await deleteMessage(id);
        if (isSuccess) {
            dispatch({
                type: ActionTypes.DeleteMessage,
                payload: {
                    linkmanId,
                    messageId: id,
                    shouldDelete: isAdmin,
                } as DeleteMessagePayload,
            });
            this.setState({ showButtonList: false });
        }
    };

    handleClickAvatar(showUserInfo: (userinfo: any) => void) {
        const { isSelf, userId, type, username, avatar } = this.props;
        if (!isSelf && type !== 'system') {
            showUserInfo({
                _id: userId,
                username,
                avatar,
            });
        }
    }

    formatTime() {
        const { time } = this.props;
        const messageTime = new Date(time);
        const nowTime = new Date();
        if (Time.isToday(nowTime, messageTime)) {
            return Time.getHourMinute(messageTime);
        }
        if (Time.isYesterday(nowTime, messageTime)) {
            return `昨天 ${Time.getHourMinute(messageTime)}`;
        }
        return `${Time.getMonthDate(messageTime)} ${Time.getHourMinute(
            messageTime,
        )}`;
    }

    renderContent() {
        const {
            id,
            isSelf,
            type,
            content,
            loading,
            percent,
            originUsername,
        } = this.props;
        switch (type) {
            case 'text': {
                return <TextMessage content={content} />;
            }
            case 'image': {
                return (
                    <ImageMessage
                        src={content}
                        loading={loading}
                        percent={percent}
                        messageId={id}
                        isSelf={isSelf}
                    />
                );
            }
            case 'file': {
                return <FileMessage file={content} percent={percent} failed={this.props.failed} />;
            }
            case 'code': {
                return <CodeMessage code={content} />;
            }
            case 'url': {
                return <UrlMessage url={content} />;
            }
            case 'inviteV2': {
                return <InviteMessageV2 inviteInfo={content} />;
            }
            case 'system': {
                return (
                    <SystemMessage
                        message={content}
                        username={originUsername}
                    />
                );
            }
            case 'watch': {
                return <WatchMessage roomId={this.props.linkmanId} content={content} />;
            }
            default:
                return <div className="unknown">不支持的消息类型</div>;
        }
    }

    render() {
        const {
            isSelf,
            avatar,
            tag,
            tagStyle,
            tagColorMode,
            username,
        } = this.props;
        const { showButtonList } = this.state;

        if (this.props.type === 'watch') {
            return <div ref={this.$container} data-message-id={this.props.id} style={{ margin: '8px 0 18px', maxWidth: '100%' }}>{this.renderContent()}</div>;
        }

        let tagColor = `rgb(${themes.default.primaryColor})`;
        if (tagColorMode === 'fixedColor') {
            tagColor = getRandomColor(tag);
        } else if (tagColorMode === 'randomColor') {
            tagColor = getPerRandomColor(username);
        }

        return (
            <div
                className={`${Style.message} ${isSelf ? Style.self : ''} ${this.props.type === 'image' ? Style.imageOnly : ''}`}
                ref={this.$container}
                data-message-id={this.props.id}
            >
                <ShowUserOrGroupInfoContext.Consumer>
                    {(context) => (
                        <Avatar
                            title={this.props.username ? `右键 @${this.props.username}` : undefined}
                            className={Style.avatar}
                            userId={this.props.userId}
                            src={avatar}
                            size={44}
                            onClick={() =>
                                // @ts-ignore
                                this.handleClickAvatar(context.showUserInfo)
                            }
                            onContextMenu={(e: React.MouseEvent) => {
                                e.preventDefault();
                                if (this.props.username) {
                                    window.dispatchEvent(new CustomEvent('insertAtUser', { detail: { username: this.props.username } }));
                                }
                            }}
                        />
                    )}
                </ShowUserOrGroupInfoContext.Consumer>
                <div className={Style.right}>
                    <div className={Style.nicknameTimeBlock}>
                        {tag && (
                            <UserTag
                                className={Style.tag}
                                text={tag}
                                tagStyle={tagStyle}
                                fallbackColor={tagColor}
                            />
                        )}
                        <span className={Style.nickname} onContextMenu={(e: React.MouseEvent) => {
                            e.preventDefault();
                            if (this.props.username) {
                                window.dispatchEvent(new CustomEvent('insertAtUser', { detail: { username: this.props.username } }));
                            }
                        }}>{username}</span>
                        <span className={Style.time}>{this.formatTime()}</span>
                    </div>
                    <div
                        className={Style.contentButtonBlock}
                        onMouseEnter={this.handleMouseEnter}
                        onMouseLeave={this.handleMouseLeave}
                    >
                        <div className={Style.content}>
                            {this.renderContent()}
                        </div>
                        {showButtonList && (
                            <div className={Style.buttonList}>
                                <Tooltip
                                    placement={isSelf ? 'left' : 'right'}
                                    mouseEnterDelay={0.3}
                                    overlay={<span>撤回消息</span>}
                                >
                                    <div>
                                        <IconButton
                                            className={Style.button}
                                            icon="recall"
                                            iconSize={16}
                                            width={20}
                                            height={20}
                                            onClick={this.handleDeleteMessage}
                                        />
                                    </div>
                                </Tooltip>
                            </div>
                        )}
                    </div>
                    {this.props.failed && <div role="status" style={{ fontSize: 12, marginTop: 6 }}>
                        <span>发送未确认：{this.props.sendError || '连接失败'}</span>{' '}
                        <button type="button" title="请先确认聊天记录中没有该消息，重试可能重复发送" onClick={() => { void retryPendingMessage(this.props.id); }}>重试</button>
                    </div>}
                    <div className={Style.arrow} />
                </div>
            </div>
        );
    }
}

export default connect((state: State) => ({
    isAdmin: !!(state.user && state.user.isAdmin),
}))(Message);
