import session from './session'
import link from './link'

const customer = {
    session: Object.assign(session, session),
    link: Object.assign(link, link),
}

export default customer