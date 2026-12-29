import Api from './Api'
import Auth from './Auth'
import AppPageController from './AppPageController'
import PublicPageController from './PublicPageController'

const Controllers = {
    Api: Object.assign(Api, Api),
    Auth: Object.assign(Auth, Auth),
    AppPageController: Object.assign(AppPageController, AppPageController),
    PublicPageController: Object.assign(PublicPageController, PublicPageController),
}

export default Controllers