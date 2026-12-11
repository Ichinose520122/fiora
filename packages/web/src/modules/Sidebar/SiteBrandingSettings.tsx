import React, { useRef, useState } from 'react';
import { defaultSiteBranding, parseSiteBranding, siteBrandingFields, SiteBrandingSnapshot } from '@fiora/utils/siteBranding';
import { useSiteBrandingSnapshot } from '../../siteBranding';
import fetch from '../../utils/fetch';
import Message from '../../components/Message';
import Style from './Admin.less';

export default function SiteBrandingSettings() {
    const current = useSiteBrandingSnapshot();
    const [edited, setEdited] = useState<SiteBrandingSnapshot>();
    const [saving, setSaving] = useState(false);
    const pending = useRef(false);
    if (!current) return <p className={Style.description}>正在读取站点文案。连接恢复后可编辑。</p>;

    const draft = edited || current;
    const outdated = draft.revision !== current.revision;
    const valid = parseSiteBranding(draft.branding);
    const changed = siteBrandingFields.some(({ key }) => valid?.[key] !== current.branding[key]);

    async function save(event: React.FormEvent) {
        event.preventDefault();
        if (pending.current || outdated || !valid || !changed) return;
        pending.current = true;
        setSaving(true);
        try {
            const [error, saved] = await fetch<SiteBrandingSnapshot>('setSiteBranding', { revision: draft.revision, branding: valid });
            if (error) return;
            if (!saved) {
                Message.error('未收到保存结果，请重新打开本页确认');
                return;
            }
            setEdited(undefined);
            Message.success('站点文案已保存');
        } finally {
            pending.current = false;
            setSaving(false);
        }
    }

    return (
        <form onSubmit={save}>
            <div className={Style.twoColumns}>
                {siteBrandingFields.map(({ key, label, maxLength }) => (
                    <label className={Style.field} key={key}>
                        {label}
                        <input required disabled={saving} maxLength={maxLength} value={draft.branding[key]}
                            onChange={(event) => setEdited({ ...draft, branding: { ...draft.branding, [key]: event.target.value } })} />
                    </label>
                ))}
            </div>
            <div className={Style.brandingPreview} aria-label="登录页预览">
                <strong>欢迎回到{draft.branding.shortName}</strong>
                <span>{draft.branding.accountLabel} · {draft.branding.passwordLabel}</span>
            </div>
            {edited && !valid && <p className={Style.description}>请填写全部字段。每个字段使用一行文字。</p>}
            {outdated && <p className={Style.description} role="status">其他管理员已保存新文案，请载入最新内容后继续。</p>}
            <div className={Style.actions}>
                <button type="submit" className={Style.button} disabled={saving || outdated || !valid || !changed}>保存文案</button>
                <button type="button" className={Style.dangerButton} disabled={saving || outdated} onClick={() => setEdited({ ...current, branding: defaultSiteBranding })}>填入默认文案</button>
                {edited && <button type="button" className={Style.dangerButton} disabled={saving} onClick={() => setEdited(undefined)}>载入已保存文案</button>}
            </div>
        </form>
    );
}
