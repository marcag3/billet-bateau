import SessionController from './SessionController'
import ProfileController from './ProfileController'
import EmailChangeController from './EmailChangeController'
import ProgramInvitationAcceptController from './ProgramInvitationAcceptController'
import InstallController from './InstallController'
import PasswordResetController from './PasswordResetController'
import GoogleOAuthController from './GoogleOAuthController'

const Auth = {
    SessionController: Object.assign(SessionController, SessionController),
    ProfileController: Object.assign(ProfileController, ProfileController),
    EmailChangeController: Object.assign(EmailChangeController, EmailChangeController),
    ProgramInvitationAcceptController: Object.assign(ProgramInvitationAcceptController, ProgramInvitationAcceptController),
    InstallController: Object.assign(InstallController, InstallController),
    PasswordResetController: Object.assign(PasswordResetController, PasswordResetController),
    GoogleOAuthController: Object.assign(GoogleOAuthController, GoogleOAuthController),
}

export default Auth