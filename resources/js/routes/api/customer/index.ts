import session from './session'
import link from './link'
import programs from './programs'
import bookings from './bookings'

const customer = {
    session: Object.assign(session, session),
    link: Object.assign(link, link),
    programs: Object.assign(programs, programs),
    bookings: Object.assign(bookings, bookings),
}

export default customer