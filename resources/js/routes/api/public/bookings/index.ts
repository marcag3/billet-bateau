import cancel from './cancel'
import confirm from './confirm'

const bookings = {
    cancel: Object.assign(cancel, cancel),
    confirm: Object.assign(confirm, confirm),
}

export default bookings