import { Schema, model, Document } from 'mongoose';
import { SiteBranding } from '@fiora/utils/siteBranding';

interface SiteBrandingDocument extends Document {
    _id: string;
    revision: number;
    branding: SiteBranding;
}

const schema = new Schema({
    _id: String,
    revision: { type: Number, required: true },
    branding: { type: Schema.Types.Mixed, required: true },
});

export default model<SiteBrandingDocument>('SiteBranding', schema);
