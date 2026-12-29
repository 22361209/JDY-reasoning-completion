package com.bld.erp.system.security;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import org.springframework.web.bind.annotation.RequestMethod;

@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface WriteAccess {
    Policy value();

    enum Mode {
        PUBLIC,
        AUTHENTICATED,
        REQUEST_SCOPED_PERMISSION
    }

    enum Policy {
        ISSUE_TOKEN(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/system/api-tokens"),
        REVOKE_TOKEN(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/system/api-tokens/revoke"),
        OPEN_SALES(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/open/v1/drafts/sales-orders"),
        OPEN_PURCHASE(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/open/v1/drafts/purchase-orders"),
        LOGIN(Mode.PUBLIC, RequestMethod.POST, "/api/system/login"),
        LOGOUT(Mode.PUBLIC, RequestMethod.POST, "/api/system/logout"),
        REQUEST_PASSWORD_RESET(Mode.PUBLIC, RequestMethod.POST, "/api/system/password-reset-requests"),
        MANAGE_REGRESSION_REQUEST_FENCE(Mode.PUBLIC, RequestMethod.POST, "/api/system/regression-request-fence"),
        SAVE_WORKBENCH(Mode.AUTHENTICATED, RequestMethod.PUT, "/api/workbench/preferences"),
        CHANGE_OWN_PASSWORD(Mode.AUTHENTICATED, RequestMethod.PUT, "/api/system/password"),
        SWITCH_AUTHORIZED_ACCOUNT_SET(Mode.AUTHENTICATED, RequestMethod.POST, "/api/system/account-sets/current"),
        RELEASE_OWN_DOCUMENT_LOCK(Mode.AUTHENTICATED, RequestMethod.DELETE, "/api/document-locks/{type}/{billNo}"),
        PRINT_RECORD(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/documents/{documentType}/{billNo}/print-record"),
        CREATE_TASK(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/collaboration/tasks"),
        READ_TASK(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/collaboration/tasks/{id}/read"),
        COMPLETE_TASK(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/collaboration/tasks/{id}/complete"),
        CANCEL_TASK(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/collaboration/tasks/{id}/cancel"),
        WATCH_PLAN(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.PUT, "/api/production/plans/{id}/lines/{lineId}/watch"),
        URGENT_PRIORITY(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/collaboration/priority"),
        RESOLVE_PASTE(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/workspace/paste-resolve"),
        PREVIEW_IMPORT(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/master-data/import/jobs/{type}/preview"),
        CONFIRM_IMPORT(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/master-data/import/jobs/{jobId}/confirm"),
        PREVIEW_BOM_DIFF(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/production/boms/diff-preview"),
        SAVE_LIST_PRESET(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.POST, "/api/list-presets/{listKey}"),
        DELETE_LIST_PRESET(Mode.REQUEST_SCOPED_PERMISSION, RequestMethod.DELETE, "/api/list-presets/{listKey}/{id}");

        private final Mode mode;
        private final RequestMethod method;
        private final String path;

        Policy(Mode mode, RequestMethod method, String path) {
            this.mode = mode;
            this.method = method;
            this.path = path;
        }

        public Mode mode() {
            return mode;
        }

        public RequestMethod method() {
            return method;
        }

        public String path() {
            return path;
        }

        public boolean matches(String requestMethod, String requestPath) {
            return method.name().equals(requestMethod) && path.equals(requestPath);
        }
    }
}
