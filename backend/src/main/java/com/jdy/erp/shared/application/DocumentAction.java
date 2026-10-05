package com.jdy.erp.shared.application;

/** Permission intent; this does not add a document's business capabilities. */
public enum DocumentAction {
    READ, CREATE, AUDIT, REVERSE, DELETE, LOCK
}
