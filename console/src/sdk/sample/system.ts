import { keepInFiles } from '../agents/keepFile.mjs'
import { systemOf } from '../agents/index'
import { harbour } from './harbour'

export { SAMPLE, harbour } from './harbour'
/** The harbour as its agents have it: what they change is kept on this machine, where its page finds it. */
export default systemOf(harbour(keepInFiles('harbour')))
