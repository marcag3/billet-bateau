import PublicProgramController from './PublicProgramController'
import PublicBookingController from './PublicBookingController'
import PublicBookingHoldController from './PublicBookingHoldController'
import PublicBookingCancelController from './PublicBookingCancelController'
import PublicBookingAttendanceController from './PublicBookingAttendanceController'
import CustomerSessionController from './CustomerSessionController'
import CustomerLinkController from './CustomerLinkController'
import CustomerPrefillController from './CustomerPrefillController'
import CustomerBookingController from './CustomerBookingController'
import PowerSyncCredentialsController from './PowerSyncCredentialsController'
import PowerSyncUploadController from './PowerSyncUploadController'
import PresignUploadController from './PresignUploadController'
import ProgramController from './ProgramController'
import ProgramInvitationController from './ProgramInvitationController'
import ProgramMembershipController from './ProgramMembershipController'

const Api = {
    PublicProgramController: Object.assign(PublicProgramController, PublicProgramController),
    PublicBookingController: Object.assign(PublicBookingController, PublicBookingController),
    PublicBookingHoldController: Object.assign(PublicBookingHoldController, PublicBookingHoldController),
    PublicBookingCancelController: Object.assign(PublicBookingCancelController, PublicBookingCancelController),
    PublicBookingAttendanceController: Object.assign(PublicBookingAttendanceController, PublicBookingAttendanceController),
    CustomerSessionController: Object.assign(CustomerSessionController, CustomerSessionController),
    CustomerLinkController: Object.assign(CustomerLinkController, CustomerLinkController),
    CustomerPrefillController: Object.assign(CustomerPrefillController, CustomerPrefillController),
    CustomerBookingController: Object.assign(CustomerBookingController, CustomerBookingController),
    PowerSyncCredentialsController: Object.assign(PowerSyncCredentialsController, PowerSyncCredentialsController),
    PowerSyncUploadController: Object.assign(PowerSyncUploadController, PowerSyncUploadController),
    PresignUploadController: Object.assign(PresignUploadController, PresignUploadController),
    ProgramController: Object.assign(ProgramController, ProgramController),
    ProgramInvitationController: Object.assign(ProgramInvitationController, ProgramInvitationController),
    ProgramMembershipController: Object.assign(ProgramMembershipController, ProgramMembershipController),
}

export default Api