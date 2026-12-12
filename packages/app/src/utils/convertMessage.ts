// function convertRobot10Message(message) {
//     if (message.from._id === '5adad39555703565e7903f79') {
//         try {
//             const parseMessage = JSON.parse(message.content);
//             message.from.tag = parseMessage.source;
//             message.from.avatar = parseMessage.avatar;
//             message.from.username = parseMessage.username;
//             message.type = parseMessage.type;
//             message.content = parseMessage.content;
//         } catch (err) {
//             console.warn('解析robot10消息失败', err);
//         }
//     }
// }

import { Message } from '../types/redux';

const WuZeiNiangImage = require('../assets/images/wuzeiniang.gif');

function convertSystemMessage(message: Message) {
    if (message.type === 'system' && !message.deleted) {
        message.from._id = 'system';
        message.from.originUsername = message.from.username;
        message.from.username = '乌贼娘殿下';
        message.from.avatar = WuZeiNiangImage;
        message.from.tag = 'system';

        let content = null;
        try {
            content = JSON.parse(message.content);
        } catch {
            content = {
                command: 'parse-error',
            };
        }
        switch (content?.command) {
            case 'watch': {
                if (content.invite === true) {
                    message.type = 'watch';
                    message.content = JSON.stringify({ source: typeof content.source === 'string' ? content.source : '',
                        title: typeof content.title === 'string' ? content.title : '放映室',
                        cover: typeof content.cover === 'string' ? content.cover : '' });
                } else message.content = String(content.value || '放映室指令已处理');
                break;
            }
            case 'music':
            case 'pixiv': {
                message.content = typeof content.value === 'string' ? content.value : '操作已处理';
                break;
            }
            case 'roll': {
                message.content = `掷出了${content.value}点 (上限${content.top}点)`;
                break;
            }
            case 'rps': {
                message.content = `使出了 ${content.value}`;
                break;
            }
            default: {
                message.content = '不支持的指令';
            }
        }
    } else if (message.deleted) {
        message.type = 'system';
        message.from._id = 'system';
        message.from.originUsername = message.from.username;
        message.from.username = '乌贼娘殿下';
        message.from.avatar = WuZeiNiangImage;
        message.from.tag = 'system';
        message.content = `撤回了消息`;
    }

    return message;
}

/**
 * 处理文本消息的html转义字符
 * @param {Object} message 消息
 */
function convertMessageHtml(message: Message) {
    if (message.type === 'text') {
        message.content = message.content
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>');
    }
    return message;
}

export default function convertMessage(message: Message) {
    const copy = { ...message, ...(message.from ? { from: { ...message.from } } : {}) };
    convertSystemMessage(copy);
    convertMessageHtml(copy);
    return copy;
}
