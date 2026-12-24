import session from './session'
import link from './link'
import bookings from './bookings'

const customer = {
    session: Object.assign(session, session),
    link: Object.assign(link, link),
    bookings: Object.assign(bookings, bookings),
}

export default customer