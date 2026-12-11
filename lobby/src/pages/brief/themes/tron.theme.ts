import type { Theme } from 'bifrost-sdk/agents'
import { coloursOf } from './tokens'

const tron: Theme = {
  id: 'tron', name: 'Tron', mode: 'dark', more: { corner: '0' },
  colours: coloursOf(`
    --ground: #05080f;
    --panel: #0a1420;
    --text: #d8fbff;
    --accent: #22e0ff;
    --good: #2ee6a6;
    --warn: #ffc14d;
    --bad: #ff5c8a;
  `),
}
export default tron
