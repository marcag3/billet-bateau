import hold from './hold'
import cancel from './cancel'
import confirm from './confirm'

const bookings = {
    hold: Object.assign(hold, hold),
    cancel: Object.assign(cancel, cancel),
    confirm: Object.assign(confirm, confirm),
}

export default bookings