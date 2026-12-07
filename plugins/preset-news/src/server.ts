import { presetPlugin } from '@funa-cms/preset-kit/server'
import { news } from './shape'

export const newsPreset = presetPlugin(news)
export default newsPreset
