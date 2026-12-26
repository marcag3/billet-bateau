import Api from './Api'
import Auth from './Auth'
import AppServiceWorkerConfigController from './AppServiceWorkerConfigController'
import PublicPageController from './PublicPageController'

const Controllers = {
    Api: Object.assign(Api, Api),
    Auth: Object.assign(Auth, Auth),
    AppServiceWorkerConfigController: Object.assign(AppServiceWorkerConfigController, AppServiceWorkerConfigController),
    PublicPageController: Object.assign(PublicPageController, PublicPageController),
}

export default Controllers