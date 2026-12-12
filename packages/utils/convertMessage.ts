import WuZeiNiangImage from '@fiora/assets/images/wuzeiniang.gif';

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

function convertSystemMessage(message: any) {
    if (message.type === 'system' && !message.deleted) {
        message.from._id = 'system';
        message.from.originUsername = message.from.username;
        message.from.username = '乌贼娘殿下';
        message.from.avatar = WuZeiNiangImage;
        message.from.tag = 'system';

        let content;
        try {
            content = JSON.parse(message.content);
        } catch (error) {
            message.content = '无效的系统消息';
            return;
        }
        if (!content || typeof content !== 'object') {
            message.content = '无效的系统消息';
            return;
        }
        switch (content.command) {
            case 'watch': {
                if (content.invite === true) {
                    message.type = 'watch';
                    message.content = JSON.stringify({ source: typeof content.source === 'string' ? content.source : '',
                        title: typeof content.title === 'string' ? content.title : '放映室',
                        cover: typeof content.cover === 'string' ? content.cover : '' });
                } else message.content = String(content.value || '放映室指令已处理');
                break;
            }
            case 'pixiv': {
                message.content = typeof content.value === 'string' ? content.value : '无效的 Pixiv 回复';
                break;
            }
            case 'music': {
                message.content = typeof content.value === 'string' ? content.value : '无效的音乐回复';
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
}

export default function convertMessage(message: any) {
    convertSystemMessage(message);
    return message;
}
