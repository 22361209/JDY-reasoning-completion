<template>
  <p v-if="shellSession.endingSession.value" role="status">正在退出登录…</p>
  <LoginPage v-else-if="!isAuthenticated" ref="loginPageRef" :account-sets="loginAccountSets" :message="loginPageMessage" @login-success="handleLoginSuccess" />
  <div
    v-else
    class="erp-shell"
    :class="{ compact: preferences.compactDensity.value, 'nav-collapsed': navCollapsed }"
    @pointerdown.capture="dismissOutsideMenus"
    @focusin.capture="dismissOutsideMenus"
    @keydown.esc="closeShellMenus"
  >
    <div class="navigation-zone" @mouseleave="closeNavigation">
      <aside class="primary-nav" aria-label="主模块导航">
        <ShellBrand />
        <nav id="primary-modules" aria-label="业务模块">
          <button
            class="primary-nav__item"
            :class="{ active: !modulePanelOpen && tabs.activeTab.value.kind === 'home' }"
            type="button"
            title="首页工作台"
            aria-label="首页工作台"
            @mouseenter="closeNavigation"
            @focus="closeNavigation"
            @click="tabs.activeTabId.value = 'home'"
          >
            <ShellIcon name="工作台" /><span>工作台</span>
          </button>
          <template v-for="module in visibleModules" :key="module.name">
            <div v-if="module.name === '销售管理' || module.name === '基础资料'" class="nav-label">
              {{ module.name === '销售管理' ? '业务管理' : '资料与设置' }}
            </div>
            <button
              class="primary-nav__item"
              :class="{ active: (modulePanelOpen ? activeModuleName : tabs.activeTab.value.module) === module.name }"
              type="button"
              :title="module.name"
              :aria-label="module.name"
              aria-controls="module-panel"
              :aria-expanded="modulePanelOpen && activeModuleName === module.name"
              :data-testid="`module-${module.name}`"
              @mouseenter="selectModule(module.name)"
              @focus="selectModule(module.name)"
              @click="selectModule(module.name)"
              @keydown.right.prevent="focusModulePanel(module.name)"
              @keydown.enter.prevent="focusModulePanel(module.name)"
            >
              <ShellIcon :name="module.name" /><span>{{ module.name }}</span><ShellIcon class="nav-chevron" name="右侧" :size="14" />
            </button>
          </template>
          <template v-if="recentTabs.length && !navCollapsed">
            <div class="nav-label">最近打开</div>
            <button
              v-for="tab in recentTabs"
              :key="tab.id"
              class="primary-nav__item nav-recent"
              type="button"
              :title="tab.title"
              @mouseenter="closeNavigation"
              @focus="closeNavigation"
              @click="tabs.activeTabId.value = tab.id"
            >
              <ShellIcon name="单据" :size="15" /><span>{{ tab.title }}</span>
            </button>
          </template>
        </nav>
        <details ref="userMenu" class="user-menu" @mouseenter="closeNavigation">
          <summary class="user-chip" data-testid="session-account-menu" :aria-label="`账号菜单，${session.userName.value}，${session.userRole.value}`">
            <b class="user-avatar">{{ session.userName.value.slice(0, 1) }}</b>
            <span>
              <strong data-testid="session-user-name">{{ session.userName.value }}</strong>
              <small data-testid="session-user-role">{{ session.userRole.value }}</small>
            </span>
            <ShellIcon name="展开" :size="15" />
          </summary>
          <div class="global-menu account-menu">
            <div v-if="isAdminUser || accountSets.length > 1" class="account-menu__section">
              <strong>账套</strong>
              <select v-model="selectedAccountSetCode" data-testid="account-menu-account-set" aria-label="选择账套">
                <option v-for="accountSet in accountSets" :key="accountSet.code" :value="accountSet.code">{{ accountSet.name }}</option>
              </select>
              <button type="button" data-testid="account-menu-switch-account-set" @click="switchAccountSetFromMenu">切换账套</button>
              <button v-if="isAdminUser" type="button" data-testid="account-menu-open-account-set" @click="openAccountSetSettings">账套管理</button>
              <small v-if="accountSetSwitchMessage" role="status" data-testid="account-set-switch-message">{{ accountSetSwitchMessage }}</small>
            </div>
            <button type="button" data-testid="session-password-change" @click="closeShellMenus(); passwordChangeDialogRef?.openPasswordDialog()"><ShellIcon name="密码" :size="16" />修改密码</button>
            <button type="button" data-testid="session-logout" @click="logoutCurrentUser"><ShellIcon name="退出" :size="16" />退出登录</button>
          </div>
        </details>
      </aside>
      <section v-show="modulePanelOpen" id="module-panel" ref="modulePanel" class="module-panel" data-testid="module-panel" :aria-hidden="!modulePanelOpen">
        <div class="module-panel__header">
          <ShellIcon :name="activeModuleName" :size="20" />
          <h1>{{ activeModuleName }}</h1>
          <button class="shell-icon-button" type="button" title="收起功能导航" aria-label="收起功能导航" @click="closeNavigation">
            <ShellIcon name="关闭" />
          </button>
        </div>
        <div v-if="activeModule.excluded" class="module-shell">
          <strong>{{ activeModuleName }}</strong>
          <span>该模块不进入首版深层业务，只保留可见壳层。</span>
        </div>
        <div v-else-if="activeEntryGroups.length" class="entry-groups">
          <section v-for="group in activeEntryGroups" :key="group.title" class="entry-group">
            <div class="entry-group__title">{{ group.title }}</div>
            <div class="entry-list">
              <div v-for="entry in group.entries" :key="entry.id" class="entry-row">
                <button
                  class="entry-name"
                  type="button"
                  :data-testid="`entry-${entry.id}`"
                  @click="openEntry(entry)"
                >
                  {{ entry.label }}<small v-if="deliveryEntryLabel(entry.id)" class="delivery-entry-label"> · {{ deliveryEntryLabel(entry.id) }}</small>
                </button>
                <button
                  v-if="entry.queryable"
                  class="entry-query"
                  type="button"
                  :aria-label="`查询${entry.label}`"
                  :data-testid="`query-${entry.id}`"
                  @click="openQueryEntry(entry)"
                >
                  查询
                </button>
              </div>
            </div>
          </section>
        </div>
        <p v-if="!activeModule.excluded && !activeEntryGroups.length" class="module-empty">该模块暂无可用功能</p>
      </section>
    </div>
    <main class="workbench">
      <header class="global-bar">
        <button
          class="shell-icon-button"
          type="button"
          :aria-label="navCollapsed ? '展开导航' : '收起导航'"
          :title="navCollapsed ? '展开导航' : '收起导航'"
          aria-controls="primary-modules"
          :aria-expanded="!navCollapsed"
          @click="navCollapsed = !navCollapsed"
        >
          <ShellIcon name="导航" :size="19" />
        </button>
        <div class="shell-breadcrumb">
          <template v-if="tabs.activeTab.value.kind !== 'home'">
            <span>{{ tabs.activeTab.value.module }}</span>
            <ShellIcon name="右侧" :size="14" />
          </template>
          <strong>{{ tabs.activeTab.value.title }}</strong>
        </div>
        <HomeFeatureSearch v-model="keyword" :groups="homeSearchGroups" @open="openHomeSearchEntry" />
        <details ref="tenantMenu" class="tenant-switcher">
          <summary :title="session.tenantName.value" :aria-label="`当前账套，${session.tenantName.value}。切换账套`">
            <ShellIcon name="账套" :size="16" />
            <strong>{{ session.tenantName.value }}</strong>
            <ShellIcon name="展开" :size="14" />
          </summary>
          <div class="global-menu tenant-menu" data-testid="tenant-switch-menu">
            <strong>当前账套</strong>
            <span>{{ currentAccountSet?.name || session.tenantName.value }}</span>
            <em>{{ session.accountSetCode.value }} / {{ currentAccountSetStatus }}</em>
            <div class="tenant-menu__list" data-testid="tenant-switch-list">
              <button
                v-for="accountSet in accountSets"
                :key="accountSet.code"
                type="button"
                class="tenant-menu__row"
                :class="{ active: accountSet.code === session.accountSetCode.value }"
                :disabled="accountSet.status !== 'READY' || accountSet.code === session.accountSetCode.value || accountSetSwitching"
                :data-testid="`tenant-switch-${accountSet.code}`"
                @click="requestAccountSetSwitch(accountSet.code)"
              >
                <strong>{{ accountSet.name }}</strong>
                <span>{{ accountSet.code }} / {{ accountSet.initialized ? "已初始化" : "未初始化" }}</span>
              </button>
            </div>
            <button v-if="isAdminUser" type="button" data-testid="tenant-menu-open-account-set" @click="openAccountSetSettings">账套管理</button>
            <small v-if="accountSetSwitchMessage" role="status">{{ accountSetSwitchMessage }}</small>
          </div>
        </details>
      </header>
      <nav v-show="tabs.tabs.value.length > 1" ref="workTabs" class="work-tabs" aria-label="内部页签" data-testid="work-tabs">
        <div
          v-for="tab in tabs.tabs.value"
          :key="tab.id"
          class="work-tab"
          :class="{ active: tabs.activeTabId.value === tab.id, dirty: tab.dirty }"
        >
          <button
            class="tab-open"
            type="button"
            :aria-current="tabs.activeTabId.value === tab.id ? 'page' : undefined"
            :title="tab.dirty ? `${tab.title}（未保存）` : tab.title"
            :data-testid="`tab-${tab.id}`"
            @click="tabs.activeTabId.value = tab.id"
          >
            <ShellIcon v-if="tab.kind === 'home'" name="工作台" :size="14" />
            <span>{{ tab.title }}</span>
            <b v-if="tab.dirty" aria-label="未保存">*</b>
          </button>
          <button
            v-if="tab.id !== 'home'"
            class="tab-close"
            type="button"
            :aria-label="`关闭${tab.title}`"
            :aria-disabled="tab.id === masterDataImportTabId && masterDataImportCommitting"
            :title="tab.id === masterDataImportTabId && masterDataImportCommitting ? '正在确认导入，取得最终结果前不能关闭' : `关闭${tab.title}`"
            :data-testid="`close-${tab.id}`"
            @click.stop="requestTabClose(tab.id)"
          >
            <ShellIcon name="关闭" :size="14" />
          </button>
        </div>
      </nav>
      <section class="content-area" :class="{ 'content-area--with-boundary': activeDocumentReadAllowed && Boolean(deliveryPolicyForEntry(tabs.activeTab.value.id)?.notice) }" data-testid="content-area">
        <CapabilityBoundaryNotice v-if="partnerEntries.some(e => e.id === tabs.activeTab.value.id && canOpenEntry(e))"
          :entry-id="tabs.activeTab.value.id" />
        <template v-for="entry in partnerEntries" :key="entry.id">
          <component v-if="partnerTab(entry.id) && canOpenEntry(entry)"
            :is="entry.id === 'customer-material-price' ? CustomerMaterialPricePage : SupplierMaterialPricePage"
            v-show="tabs.activeTab.value.id === entry.id"
            :key="JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value, partnerManage(entry.id)])"
            :revision="importRevisions[entry.id]" :manage="partnerManage(entry.id)" :account="session.accountSetId.value"
            @import="openMasterDataImport({listKey:entry.id, type:entry.id === 'customer-material-price' ? 'customerMaterialPrice' : 'supplierMaterialPrice'})"
            @dirty="(value: boolean) => markPartnerDirty(entry.id, value)" />
        </template>
        <ProductFitmentPage
          v-if="fitmentTab && fitmentAllowed"
          v-show="tabs.activeTab.value.id === 'product-fitment'"
          :key="JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value, session.hasPermission(fitmentPermissions.manage)])"
          :account="session.accountSetId.value"
          :manage="session.hasPermission(fitmentPermissions.manage)"
          :selection="fitmentSelection"
          ref="fitmentPage"
          @import="type => openMasterDataImport({listKey:'product-fitment', type})"
          @dirty="markFitmentDirty"
        />
        <MasterDataImportPage
          :key="JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value, importAccess])"
          v-if="hasMasterDataImportTab && importAccess.some(Boolean)"
          v-show="tabs.activeTab.value.id === masterDataImportTabId"
          ref="masterDataImportPageRef"
          :tenant-name="session.tenantName.value"
          :account-set-code="session.accountSetCode.value"
          :general="importAccess[0]"
          :fitment-manage="importAccess[1]"
          :customer-manage="importAccess[2]" :supplier-manage="importAccess[3]"
          :can-import="importAccess.some(Boolean)"
          @imported="refreshImportedList"
          @committing-change="masterDataImportCommitting = $event"
          @dirty-change="markMasterDataImportDirty"
          @open-list="openMasterDataImportTargetList"
        />
        <NumberingRuleSettingsPage
          v-if="hasNumberingRuleSettingsTab"
          v-show="tabs.activeTab.value.id === numberingRuleSettingsTabId"
          :can-manage="canManageNumberingRules"
          @dirty-change="markNumberingRuleSettingsDirty"
        />
        <template v-if="!partnerEntries.some(e => e.id === tabs.activeTab.value.id) && tabs.activeTab.value.id !== 'product-fitment' && tabs.activeTab.value.id !== masterDataImportTabId && tabs.activeTab.value.id !== numberingRuleSettingsTabId">
        <CapabilityBoundaryNotice v-if="activeDocumentReadAllowed" :entry-id="tabs.activeTab.value.id" />
        <p v-if="!activeDocumentReadAllowed" class="form-message" data-testid="document-read-forbidden">当前入口尚未开放或当前账号没有读取权限，请联系管理员。</p>
        <div v-else-if="tabs.activeTab.value.kind === 'home'" class="home-board">
          <section class="home-head">
            <div>
              <h2>工作台</h2>
              <p data-testid="home-account-set-summary">{{ session.tenantName.value }} · {{ session.accountSetCode.value }} · {{ currentAccountSetStatus }}</p>
            </div>
            <div v-if="homeCreateEntries.length" class="home-create">
              <button
                v-for="entry in homeCreateEntries"
                :key="entry.id"
                type="button"
                :class="{ 'primary-action': entry === homeCreateEntries.at(-1) }"
                :disabled="accountSetSwitching"
                @click="openEntry(entry)"
              >
                <ShellIcon name="新增" :size="16" />新增{{ entry.label }}
              </button>
            </div>
          </section>
          <section v-if="authorizedHomePendingTodos.length" class="home-todos" aria-label="业务待办" data-testid="home-pending-todos">
            <div v-for="todo in authorizedHomePendingTodos" :key="todo.listKey" class="home-todo" :data-testid="`home-todo-${todo.listKey}`">
              <button
                type="button"
                :disabled="accountSetSwitching || homePendingTodoStates[todo.listKey]?.forbidden"
                :data-testid="`home-todo-open-${todo.listKey}`"
                @click="openHomePendingTodo(todo)"
              >
                <span>{{ todo.label }}</span>
                <strong :data-testid="`home-todo-count-${todo.listKey}`" :aria-label="`${todo.label}单据数量`">{{ homePendingTodoStates[todo.listKey]?.loading ? "…" : homePendingTodoStates[todo.listKey]?.total ?? "—" }}</strong>
                <span class="home-todo__link">查看单据<ShellIcon name="查看" :size="15" /></span>
              </button>
              <p v-if="homePendingTodoStates[todo.listKey]?.message" class="form-message">{{ homePendingTodoStates[todo.listKey]?.message }}</p>
            </div>
          </section>
          <h3 v-if="homeQuickGroups.length">常用功能</h3>
          <div v-if="homeQuickGroups.length" class="quick-grid">
            <section v-for="group in homeQuickGroups" :key="group.module" class="quick-card">
              <div class="quick-card__head">
                <ShellIcon :name="group.module" />
                <strong>{{ group.module }}</strong>
                <span>{{ group.entries.length }}</span>
              </div>
              <div class="quick-card__body">
                <button
                  v-for="entry in group.entries"
                  :key="entry.id"
                  type="button"
                  class="quick-entry"
                  @click="openEntry(entry)"
                >
                  {{ entry.label }}<small v-if="deliveryEntryLabel(entry.id)" class="delivery-entry-label"> · {{ deliveryEntryLabel(entry.id) }}</small>
                </button>
              </div>
            </section>
          </div>
          <p v-else class="home-empty">当前账号暂无可用功能，请联系管理员。</p>
        </div>
        <div v-else-if="tabs.activeTab.value.kind === 'panel'" class="panel-page">
          <h2>{{ tabs.activeTab.value.title }}</h2>
          <p>模块功能面板在统一工作容器内打开，左侧和顶部全局区保持稳定。</p>
          <div class="empty-shell">请选择功能名称、查询小按钮或直达新增入口继续。</div>
        </div>
        <div v-else-if="tabs.activeTab.value.kind === 'shell' && !implementedShellEntryIds.has(tabs.activeTab.value.id)" class="panel-page">
          <h2>{{ tabs.activeTab.value.title }}</h2>
          <div class="empty-shell">首版范围裁剪：该入口仅保留壳层，不进入深层业务页。</div>
        </div>
        <AccountSetSettingsPage
          v-else-if="tabs.activeTab.value.id === 'account-set-settings'"
          :account-sets="accountSets"
          :current-account-set-code="session.accountSetCode.value"
          :is-admin="session.isPlatformAdmin.value"
          :tenant-admin="session.userRoleCode.value === 'ADMIN'"
          :can-manage="isAdminUser"
          :can-maintain="session.hasPermission('system.account_set.manage')"
          @account-sets-changed="replaceAccountSets"
          @account-set-switch-requested="requestAccountSetSwitch"
        />
        <OpeningStockPage
          v-else-if="tabs.activeTab.value.id === 'opening-stock-settings'"
        />
        <SecuritySettingsPage
          v-else-if="tabs.activeTab.value.id === 'security-settings'"
          :can-manage="canManageSecuritySettings"
          @password-policy-updated="activePasswordPolicy = $event"
        />
        <NotificationProviderSettingsPage
          v-else-if="tabs.activeTab.value.id === 'notification-provider-settings'"
          :can-manage="canManageNotificationProviderSettings"
        />
        <UserManagementPage
          v-else-if="tabs.activeTab.value.id === 'user-role-list'"
          :can-manage="canManageRolePermissions"
          :current-account-set-code="session.accountSetCode.value"
        />
        <PermissionMatrixPage
          v-else-if="tabs.activeTab.value.id === 'role-permission-settings'"
          :can-manage="canManageRolePermissions"
        />
        <div v-else-if="tabs.activeTab.value.id === 'print-template-settings' && canManagePrintTemplates" class="print-template-page">
          <section class="print-template-head">
            <div>
              <h2>打印模板</h2>
              <p>草稿仅维护员可见，发布后生效。新副本首次发布前可选择角色和修改名称。</p>
            </div>
            <div class="print-template-head__actions">
              <button type="button" :disabled="printBusy || !printTemplatesReady" data-testid="print-template-copy" @click="copyActivePrintTemplate">基于此模板新建副本</button>
              <button class="primary-action" type="button" :disabled="printBusy || !printTemplatesReady || !printTemplateForm.editLayout" data-testid="print-template-save" @click="saveActivePrintTemplate">保存草稿</button>
              <button type="button" :disabled="printBusy || !printTemplatesReady || !printTemplateForm.hasDraft || printTemplateEdited" data-testid="print-template-publish" @click="persistPrintTemplate('publish')">发布生效</button>
              <button type="button" :disabled="printBusy || !printTemplatesReady || printTemplateForm.isBuiltin || !printTemplateForm.enabled || printTemplateEdited" data-testid="print-template-default" @click="persistPrintTemplate('default')">设为当前范围默认</button>
              <button type="button" :disabled="printBusy || !printTemplatesReady || printTemplateEdited" data-testid="print-template-restore" @click="persistPrintTemplate('restore')">恢复为系统内置默认</button>
              <button type="button" :disabled="printBusy || !printTemplatesReady || printTemplateForm.isBuiltin" @click="persistPrintTemplate('history')">最近发布记录</button>
            </div>
          </section>
          <section class="print-template-body">
            <aside class="print-template-list" aria-label="单据类型">
              <button
                v-for="template in printDocumentOptions"
                :disabled="printBusy"
                :key="template.documentType"
                type="button"
                :class="{ active: template.documentType === printTemplateForm.documentType }"
                :data-testid="`print-template-row-${template.documentType}`"
                @click="selectPrintTemplate(template.documentType)"
              >
                <strong>{{ template.documentTitle }}</strong>
                <span>{{ template.templateName }}{{ template.roleCode ? ` / ${template.roleCode}` : "" }}</span>
              </button>
            </aside>
            <form class="print-template-form" @submit.prevent="saveActivePrintTemplate">
              <label>
                单据类型
                <select :disabled="printBusy" v-model="printTemplateForm.documentType" data-testid="print-template-document-type" @change="selectPrintTemplate(printTemplateForm.documentType)">
                  <option v-for="template in printDocumentOptions" :key="template.documentType" :value="template.documentType">{{ template.documentTitle }}</option>
                </select>
              </label>
              <label>
                当前模板
                <select :disabled="printBusy" v-model="printTemplateForm.templateCode" data-testid="print-template-code" @change="selectPrintTemplate(printTemplateForm.documentType, printTemplateForm.templateCode)">
                  <option v-for="template in currentDocumentTemplates" :key="template.templateCode" :value="template.templateCode">
                    {{ template.isBuiltin ? "BUILTIN_STANDARD（系统内置·只读）" : template.templateName + "（" + (template.roleCode || "通用") + "）" }}
                    {{ template.publishedRevisionNo ? " · 已发布 V" + template.publishedRevisionNo : "" }}
                    {{ template.hasDraft ? " · 含未发布草稿" : "" }}{{ template.isDefault ? " · 当前默认" : "" }}
                  </option>
                </select>
              </label>
              <label>
                作用范围
                <select v-model="printTemplateForm.roleCode" :disabled="printBusy || !printTemplateForm.editLayout || printTemplateForm.enabled" @change="printTemplateEdited = true" data-testid="print-template-role-code">
                  <option value="">通用</option>
                  <option v-for="code in printRoleOptions" :key="code" :value="code">{{ code }}</option>
                </select>
              </label>
              <label>
                模板名称
                <input v-model="printTemplateForm.templateName" :disabled="printBusy || !printTemplateForm.editLayout || printTemplateForm.enabled" data-testid="print-template-name" @input="printTemplateEdited = true" />
              </label>
              <label>
                纸张
                <select v-model="printTemplateForm.paperSize" :disabled="printBusy || !printTemplateForm.editLayout" @change="printTemplateEdited = true" data-testid="print-template-paper-size">
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                </select>
              </label>
              <label>
                方向
                <select v-model="printTemplateForm.pageOrientation" :disabled="printBusy || !printTemplateForm.editLayout" @change="printTemplateEdited = true" data-testid="print-template-page-orientation">
                  <option value="PORTRAIT">纵向</option>
                  <option value="LANDSCAPE">横向</option>
                </select>
              </label>
              <label>
                联次
                <input v-model.number="printTemplateForm.copyCount" :disabled="printBusy || !printTemplateForm.editLayout" type="number" min="1" max="5" step="1" @input="printTemplateEdited = true" data-testid="print-template-copy-count" />
              </label>
              <label>
                公司抬头
                <input v-model="printTemplateForm.companyName" :disabled="printBusy || !printTemplateForm.editLayout" data-testid="print-template-company" @input="printTemplateEdited = true" />
              </label>
              <div class="print-template-margin-grid print-template-form__wide">
                <label>
                  上边距 mm
                  <input v-model="printTemplateForm.marginTopMm" :disabled="printBusy || !printTemplateForm.editLayout" inputmode="decimal" @input="printTemplateEdited = true" data-testid="print-template-margin-top" />
                </label>
                <label>
                  右边距 mm
                  <input v-model="printTemplateForm.marginRightMm" :disabled="printBusy || !printTemplateForm.editLayout" inputmode="decimal" @input="printTemplateEdited = true" data-testid="print-template-margin-right" />
                </label>
                <label>
                  下边距 mm
                  <input v-model="printTemplateForm.marginBottomMm" :disabled="printBusy || !printTemplateForm.editLayout" inputmode="decimal" @input="printTemplateEdited = true" data-testid="print-template-margin-bottom" />
                </label>
                <label>
                  左边距 mm
                  <input v-model="printTemplateForm.marginLeftMm" :disabled="printBusy || !printTemplateForm.editLayout" inputmode="decimal" @input="printTemplateEdited = true" data-testid="print-template-margin-left" />
                </label>
              </div>
              <label>
                页眉说明
                <input v-model="printTemplateForm.headerNote" :disabled="printBusy || !printTemplateForm.editLayout" data-testid="print-template-header-note" @input="printTemplateEdited = true" />
              </label>
              <label class="print-template-form__wide">
                页脚说明
                <textarea v-model="printTemplateForm.footerNote" :disabled="printBusy || !printTemplateForm.editLayout" rows="3" data-testid="print-template-footer-note" @input="printTemplateEdited = true"></textarea>
              </label>
              <div class="print-template-switches">
                <label>
                  <input v-model="printTemplateForm.showSignature" :disabled="printBusy || !printTemplateForm.editLayout" type="checkbox" @change="printTemplateEdited = true" data-testid="print-template-show-signature" />
                  签字栏
                </label>
                <label>
                  <input v-model="printTemplateForm.showSeal" :disabled="printBusy || !printTemplateForm.editLayout" type="checkbox" @change="printTemplateEdited = true" data-testid="print-template-show-seal" />
                  公司章区域
                </label>
                <label>
                  <input v-model="printTemplateForm.isDefault" :disabled="printBusy || !printTemplateForm.editLayout || activeTemplateDefault" type="checkbox" @change="printTemplateEdited = true" data-testid="print-template-is-default" />
                  发布时设为默认模板
                </label>
              </div>
              <div class="print-template-preview" data-testid="print-template-preview">
                <strong>{{ activePrintTemplateTitle }}</strong>
                <span>{{ printTemplateForm.companyName }}</span>
                <span>{{ printTemplateForm.templateName }}</span>
                <span>{{ printTemplateForm.paperSize }} / {{ printTemplateForm.pageOrientation === "LANDSCAPE" ? "横向" : "纵向" }} / {{ printTemplateForm.copyCount }}联</span>
                <small>边距 {{ printTemplateForm.marginTopMm }} / {{ printTemplateForm.marginRightMm }} / {{ printTemplateForm.marginBottomMm }} / {{ printTemplateForm.marginLeftMm }} mm</small>
                <small>{{ printTemplateForm.footerNote }}</small>
              </div>
              <p v-if="printTemplateMessage" class="form-message" data-testid="print-template-message">{{ printTemplateMessage }}</p>
            </form>
          </section>
        </div>
        <BomQueryPage v-else-if="tabs.activeTabId.value === 'bom-query'"
          :key="session.masterDataSessionKey.value" :seed="bomSeed" :manage="session.hasPermission('master.data.manage')" />
        <ReportQueryPage
          v-else-if="activeReportDefinition"
          :key="activeReportDefinition.entryId"
          :definition="activeReportDefinition"
          :account-set-key="session.accountSetId.value || session.accountSetCode.value"
          @open-document="openReportSourceDocument"
        />
        <VendorPool ref="poolRef" v-else-if="['outsourcing-vendor-pool','outsourcing-material-return-list'].includes(tabs.activeTabId.value)"
          :returns="tabs.activeTabId.value === 'outsourcing-material-return-list'" />
        <DataListPage
          @open-fitment="openFitment"
          @query-bom="openBomQuery"
          v-else-if="tabs.activeTab.value.kind === 'list' || tabs.activeTab.value.kind === 'report' || Boolean(documentTypeByListTabId(tabs.activeTabId.value))"
          :list-key="tabs.activeTabId.value"
          :saved-product-filters="savedProductFilters"
          @product-filters="savedProductFilters = $event"
          @open-dictionary="openMaterialDictionary"
          :pending-todo="activePendingTodo"
          :stock-alert-product="stockAlertProductContext"
          :master-context-switching="accountSetSwitching"
          :locked="false"
          locked-object-id=""
          @push-down-sales-out="openDeliveryNoticeFromSalesOrder"
          @push-down-purchase-in="openPurchaseInFromPurchaseOrder"
          @open-document="openDocumentFromList"
          @create-document="openCreateDocumentFromList"
          @create-list-record="openCreateListRecord"
          @create-master-data="openCreateMasterData"
          @view-master-data="openViewMasterData"
          @edit-master-data="openEditMasterData"
          @copy-master-data="openCopyMasterData"
          @open-master-data-import="openMasterDataImport"
        />
        <MasterDataRecordPage
          v-else-if="activeMasterRecord"
          :record-id="activeMasterRecord.id"
          :product-id="activeMasterRecord.productId"
          :account="session.accountSetId.value"
          :fitment-read="session.hasPermission(fitmentPermissions.read)"
          :fitment-manage="session.hasPermission(fitmentPermissions.manage)"
          @fitment-dirty="markRecordFitmentDirty"
          @fitment-saved="activeMasterRecord.version = $event"
          :original-code="activeMasterRecord.originalCode"
          :version="activeMasterRecord.version"
          :saving="activeMasterRecord.saving"
          :attachment-edited-groups="activeMasterRecord.attachmentDirtyGroups"
          :can-read-attachments="session.hasPermission('master.data.manage') || session.hasPermission('inventory.stock.view')"
          :copied-without-attachments="activeMasterRecord.copiedWithoutAttachments"
          :editing="activeMasterRecord.editing"
          :read-only="activeMasterRecord.readOnly"
          :persisted="Boolean(activeMasterRecord.originalCode)"
          :dirty="activeMasterRecordDirty"
          :master-type="activeMasterRecord.type"
          :status-updating="activeMasterRecord.statusUpdating"
          :version-valid="!activeMasterRecord.sparsePatch || activeMasterRecord.version !== null"
          :can-maintain="canMaintainActiveMasterRecord"
          :can-view-stock-alert="session.hasPermission('inventory.stock.view')"
          :allow-delete="activeMasterRecord.allowDelete"
          :title="activeMasterRecord.title"
          :fields="activeMasterRecord.fields"
          :form="activeMasterRecord.form"
          :original-form="activeMasterRecord.originalForm"
          :error="activeMasterRecord.error"
          @cancel="cancelActiveMasterRecord"
          @new-record="openNewActiveMasterRecord"
          @save="saveActiveMasterRecord"
          @audit="auditActiveMasterRecord"
          @reverse-audit="reverseAuditActiveMasterRecord"
          @toggle-status="toggleActiveMasterStatus"
          @delete-record="deleteActiveMasterRecord"
          @edit-record="editActiveMasterRecord"
          @update-field="updateActiveMasterField"
          @update-attachment="updateActiveMasterAttachment"
          @attachment-busy="setMasterAttachmentBusy"
          @open-dictionary="openMaterialDictionary"
          @open-stock-alert="openActiveProductStockAlert"
        />
        <SalesOrderForm
          v-else-if="isSalesOrderForm"
          ref="salesOrderFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = 'sales-order-form'"
          @override-lock="overrideActiveDocumentLock"
          @push-down-delivery-notice="openDeliveryNoticeFromSalesOrder"
          @request-open-document="openDocumentFromModule"
        />
        <SalesQuoteForm
          v-else-if="isSalesQuoteForm"
          ref="salesQuoteFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = salesQuoteTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <SalesOutForm
          v-else-if="tabs.activeTab.value.id === outboundTabId"
          ref="outboundFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = outboundTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <SalesReturnForm
          v-else-if="tabs.activeTab.value.id === salesReturnTabId"
          ref="salesReturnFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = salesReturnTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <DeliveryNoticeForm
          v-else-if="tabs.activeTab.value.id === deliveryNoticeTabId"
          ref="deliveryNoticeFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = deliveryNoticeTabId"
          @override-lock="overrideActiveDocumentLock"
          @push-down-sales-out="openOutboundFromDeliveryNotice"
          @request-open-document="openDocumentFromModule"
        />
        <PurchaseOrderForm
          v-else-if="tabs.activeTab.value.id === purchaseOrderTabId"
          ref="purchaseOrderFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = purchaseOrderTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <PurchaseInForm
          v-else-if="tabs.activeTab.value.id === purchaseInTabId"
          ref="purchaseInFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = purchaseInTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <PurchaseRequisitionForm
          v-else-if="tabs.activeTab.value.id === purchaseRequisitionTabId"
          ref="purchaseRequisitionFormRef"
          :cache="requisitionCache"
          @open-order="billNo => openDocumentFromList({type:'purchaseOrder',row:{billNo}})"
          :title="tabs.activeTab.value.title"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.closeNow(purchaseRequisitionTabId)"
        />
        <CashTransferForm
          v-else-if="tabs.activeTab.value.id === cashTransferTabId"
          ref="cashTransferFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <PurchaseReturnForm
          v-else-if="tabs.activeTab.value.id === purchaseReturnTabId"
          ref="purchaseReturnFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = purchaseReturnTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <MaterialIssueForm
          v-else-if="tabs.activeTab.value.id === materialIssueTabId"
          ref="materialIssueFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = materialIssueTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
          @request-push-material-scrap="pushMaterialScrapFromIssue"
        />
        <MaterialReturnForm
          v-else-if="tabs.activeTab.value.id === materialReturnTabId"
          ref="materialReturnFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = materialReturnTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <MaterialScrapForm
          v-else-if="tabs.activeTab.value.id === materialScrapTabId"
          ref="materialScrapFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="materialScrapFormLocked"
          :lock-message="materialScrapFormLockMessage"
          :can-override-lock="materialScrapCanOverrideLock"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :account-set-key="session.accountSetId.value || session.accountSetCode.value"
          :has-permission="session.hasPermission"
          @override-lock="overrideActiveDocumentLock"
          @request-start-new="startNewMaterialScrapFromPage"
        />
        <ProductInForm
          v-else-if="tabs.activeTab.value.id === productInTabId"
          ref="productInFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = productInTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <BomForm
          @query-bom="openBomQuery"
          v-else-if="tabs.activeTab.value.id === bomFormTabId"
          ref="bomFormRef"
          :title="tabs.activeTab.value.title"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = 'bom-list'"
        />
        <ProductionPlanForm
          v-else-if="tabs.activeTab.value.id === productionPlanTabId"
          ref="productionPlanFormRef"
          :title="tabs.activeTab.value.title"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = 'production-plan-list'"
        />
        <ProductionTaskForm
          v-else-if="tabs.activeTab.value.id === productionTaskTabId"
          ref="productionTaskFormRef"
          :key="session.accountSetId.value || session.accountSetCode.value"
          @new-plan="openCreateListRecord({listKey:'production-plan-list'})"
          :title="tabs.activeTab.value.title"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @request-open-document="openDocumentFromModule"
        />
        <OutsourcingDocumentForm
          v-else-if="tabs.activeTab.value.id === outsourcingWorkOrderTabId"
          ref="outsourcingWorkOrderFormRef"
          kind="workOrder"
          :title="tabs.activeTab.value.title"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OutsourcingDocumentForm
          v-else-if="tabs.activeTab.value.id === outsourcingIssueTabId"
          ref="outsourcingIssueFormRef"
          kind="issue"
          :title="tabs.activeTab.value.title"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OutsourcingDocumentForm
          v-else-if="tabs.activeTab.value.id === outsourcingReceiptTabId"
          ref="outsourcingReceiptFormRef"
          kind="receipt"
          :title="tabs.activeTab.value.title"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OutsourcingDocumentForm
          v-else-if="tabs.activeTab.value.id === outsourcingReturnTabId"
          ref="outsourcingReturnFormRef"
          kind="return"
          :title="tabs.activeTab.value.title"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OutsourcingDocumentForm
          v-else-if="tabs.activeTab.value.id === outsourcingScrapTabId"
          ref="outsourcingScrapFormRef"
          kind="scrap"
          :title="tabs.activeTab.value.title"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OtherStockInForm
          v-else-if="tabs.activeTab.value.id === otherStockInTabId"
          ref="otherStockInFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = otherStockInTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <OtherStockOutForm
          v-else-if="tabs.activeTab.value.id === otherStockOutTabId"
          ref="otherStockOutFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = otherStockOutTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <StockTransferForm
          v-else-if="tabs.activeTab.value.id === stockTransferTabId"
          ref="stockTransferFormRef"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :account-set-code="session.accountSetCode.value"
          :account-set-name="currentAccountSet?.name || session.tenantName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = stockTransferTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <StockCountForm
          v-else-if="tabs.activeTab.value.id === stockCountTabId"
          ref="stockCountFormRef"
          variant="count"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = stockCountTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <StockCountForm
          v-else-if="tabs.activeTab.value.id === stockCountGainTabId"
          ref="stockCountGainFormRef"
          variant="gain"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = stockCountGainTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <StockCountForm
          v-else-if="tabs.activeTab.value.id === stockCountLossTabId"
          ref="stockCountLossFormRef"
          variant="loss"
          :title="tabs.activeTab.value.title"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="activeLockReadOnly"
          :lock-message="activeLockMessage"
          :can-override-lock="activeLockCanOverride"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :user-name="session.userName.value"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.activeTabId.value = stockCountLossTabId"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <div
          v-else
          class="panel-page"
        >
          <h2>{{ tabs.activeTab.value.title }}</h2>
          <p>该入口保留统一工作区页签，等待后续批次接入。</p>
        </div>
        </template>
      </section>
    </main>
    <div v-if="tabs.overflowMessage.value" class="modal-mask" data-testid="tab-overflow-modal">
      <div class="dialog">
        <h3>提示</h3>
        <p>{{ tabs.overflowMessage.value }}</p>
        <button class="primary-action" type="button" @click="tabs.clearOverflow">确定</button>
      </div>
    </div>
    <div v-if="tabs.pendingCloseTab.value" class="modal-mask" data-testid="dirty-close-modal">
      <div class="dialog">
        <h3>关闭确认</h3>
        <p>{{ tabs.pendingCloseTab.value.title }} 有未保存内容，关闭后将丢失本次修改。</p>
        <div class="dialog-actions">
          <button type="button" @click="tabs.cancelClose">取消</button>
          <button class="danger-action" type="button" @click="closePendingTabWithoutSaving">不保存</button>
        </div>
      </div>
    </div>
    <PasswordChangeDialog ref="passwordChangeDialogRef" :password-policy="activePasswordPolicy" @changed="handlePasswordChanged" />
  </div>
</template>
<script setup lang="ts">
import { snapshot as tradeSnapshot, sourceFx } from "./trade";
import { computed, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, watch } from "vue";
import "../styles/shell.css";
import ShellBrand from "../modules/shell/ShellBrand.vue";
import ShellIcon from "../modules/shell/ShellIcon.vue";
import {
  defaultPrintTemplateForm,
  normalizeDocumentCurrency,
  printTemplateDocumentTypes,
  type PendingPushLine,
} from "./documentModel";
import CapabilityBoundaryNotice from "../components/CapabilityBoundaryNotice.vue";
import { deliveryPolicyForEntry, deliveryCatalogEntryId, isDeliveryEntryAccessible, deliveryEntryLabel } from "./deliveryEntryPolicy";
import { excludedModules, moduleCatalog } from "../modules/catalog";
import { hasEntryPermission, isMaterialDictionary, showInNavigation, type MaterialDictionary, type ProductFilters } from "../modules/master-data/materialNavigation";
import DataListPage from "../components/DataListPage.vue";
import { masterDataBatchBusy } from "../modules/master-data/useMasterDataMaintenance";
import ReportQueryPage from "../components/report/ReportQueryPage.vue";
import { fieldOptionValue } from "../components/fields/fieldOptions";
import OtherStockInForm from "../modules/inventory/other-stock-in/OtherStockInForm.vue";
import OtherStockOutForm from "../modules/inventory/other-stock-out/OtherStockOutForm.vue";
import StockCountForm from "../modules/inventory/stock-count/StockCountForm.vue";
import StockTransferForm from "../modules/inventory/stock-transfer/StockTransferForm.vue";
import MaterialIssueForm from "../modules/production/material-issue/MaterialIssueForm.vue";
import MaterialReturnForm from "../modules/production/material-return/MaterialReturnForm.vue";
import MaterialScrapForm from "../modules/production/material-scrap/MaterialScrapForm.vue";
import {
  applyMaterialScrapSharedDetail,
  materialScrapSharedBusy,
  materialScrapSharedDirty,
  materialScrapSharedDirtyRevision,
  resetMaterialScrapRuntime,
  startNewMaterialScrapSharedRuntime
} from "../modules/production/material-scrap/useMaterialScrapDocument";
import BomQueryPage from "../modules/production/bom/BomQueryPage.vue";
import BomForm from "../modules/production/bom/BomForm.vue";
import ProductionPlanForm from "../modules/production/production-plan/ProductionPlanForm.vue";
import ProductionTaskForm from "../modules/production/production-task/ProductionTaskForm.vue";
import ProductInForm from "../modules/production/product-in/ProductInForm.vue";
import VendorPool from "../modules/outsourcing/VendorPool.vue";
import OutsourcingDocumentForm from "../modules/outsourcing/OutsourcingDocumentForm.vue";
import PurchaseInForm from "../modules/purchase/purchase-in/PurchaseInForm.vue";
import PurchaseOrderForm from "../modules/purchase/purchase-order/PurchaseOrderForm.vue";
import PurchaseRequisitionForm from "../modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue";
import PurchaseReturnForm from "../modules/purchase/purchase-return/PurchaseReturnForm.vue";
import SalesQuoteForm from "../modules/sales/sales-quote/SalesQuoteForm.vue";
import SalesOrderForm from "../modules/sales/sales-order/SalesOrderForm.vue";
import DeliveryNoticeForm from "../modules/sales/delivery-notice/DeliveryNoticeForm.vue";
import SalesOutForm from "../modules/sales/sales-out/SalesOutForm.vue";
import SalesReturnForm from "../modules/sales/sales-return/SalesReturnForm.vue";
import CashTransferForm from "../modules/finance/CashTransferForm.vue";
import MasterDataRecordPage from "../modules/master-data/MasterDataRecordPage.vue";
import { productAttachmentFields, productAttachmentGroup, type ProductAttachmentGroup } from "../modules/master-data/product/attachments";
import { isProductReferencePriceField, normalizeProductReferencePrice } from "../modules/master-data/product/referencePrice";
import { stockAlertListEntry, type StockAlertProductContext } from "../modules/inventory/stock-alert/definition";
import CustomerMaterialPricePage from "../modules/master-data/partner-price/CustomerMaterialPricePage.vue";
import SupplierMaterialPricePage from "../modules/master-data/partner-price/SupplierMaterialPricePage.vue";
import ProductFitmentPage from "../modules/master-data/fitment/ProductFitmentPage.vue";
import { fitmentPermissions, masterDataDefinitions } from "../modules/master-data/registry";
import { canEditMasterDataRecord, isMasterDataFieldEditable, isMasterDataAudited } from "../modules/master-data/auditedMaintenance";
import MasterDataImportPage from "../modules/master-data/import/MasterDataImportPage.vue";
import { masterDataImportDefinitionForList } from "../modules/master-data/import/importRegistry";
import { reportDefinitionForEntryId } from "../modules/reports/reportRegistry";
import type { ReportSourceOpenRequest } from "../modules/reports/reportTypes";
import type { MasterDataField } from "../modules/master-data/types";
import LoginPage from "../modules/system/auth/LoginPage.vue";
import PasswordChangeDialog from "../modules/system/auth/PasswordChangeDialog.vue";
import { backendStatusLabel, formatAmount, formatQty } from "../modules/shell/formatters";
import { useShellSession } from "../modules/shell/useShellSession";
import { useSourceTraceWindows } from "../modules/shell/useSourceTraceWindows";
import HomeFeatureSearch from "../modules/shell/HomeFeatureSearch.vue";
import { implementedShellEntryIds, isImplementedHomeEntry, searchHomeNavigation } from "../modules/shell/homeNavigation";
import { homePendingTodoDefinitions, type HomePendingTodoDefinition, type PendingTodoContext } from "../modules/shell/homePendingTodos";
import { useHomePendingTodos } from "../modules/shell/useHomePendingTodos";
import NotificationProviderSettingsPage from "../modules/system/notification/NotificationProviderSettingsPage.vue";
import AccountSetSettingsPage from "../modules/system/account-set/AccountSetSettingsPage.vue";
import NumberingRuleSettingsPage from "../modules/system/numbering/NumberingRuleSettingsPage.vue";
import OpeningStockPage from "../modules/inventory/opening-stock/OpeningStockPage.vue";
import PermissionMatrixPage from "../modules/system/permission/PermissionMatrixPage.vue";
import SecuritySettingsPage from "../modules/system/security/SecuritySettingsPage.vue";
import UserManagementPage from "../modules/system/user/UserManagementPage.vue";
import { clearDocumentSessionState } from "../modules/documents/useDocumentModule";
import { acquireDocumentLock, fetchDocumentLockStatus, fetchDocumentDetail, fetchPrintTemplateRoles, fetchPrintTemplates, getPrintCapabilities, overrideDocumentLock, releaseDocumentLock, clonePrintTemplate, savePrintDraft, publishPrintTemplate, setPrintDefault, printRevisions, type PrintLayout, type DocumentDetail, type DocumentLockState, type DownstreamDocumentRef, type PrintTemplateConfig } from "../services/documentApi";
import { hasDocumentPermission, type DocumentPermissionAction } from "./documentPermissions";
import type { RoutableDocumentType as OpenableDocumentType } from "../services/documentApi";
import { auditMasterData, createMasterData, deleteMasterData, patchMasterData, reverseAuditMasterData, setMasterDataStatus, updateMasterData, type MasterDataPatchValue } from "../services/listApi";
import { fetchSalesOrderDetail } from "../services/salesOrderApi";
import { pushDownMaterialIssueScrap } from "../services/productionApi";
import { switchCurrentAccountSet, type SystemAccountSet } from "../services/systemApi";
import { usePreferenceStore } from "../stores/preferences";
import { useSessionStore } from "../stores/session";
import { type WorkTabKind, useTabStore } from "../stores/tabs";
interface ShellEntry {
  id: string;
  label: string;
  module: string;
  mode: WorkTabKind;
  queryable?: boolean;
  dirty?: boolean;
  permission?: string;
  permissions?: string[];
}
interface MaterialScrapTabReplacementOptions {
  nextAction: string;
  nextBillNo?: string;
  dirtyAlreadyConfirmed?: boolean;
  confirmedSnapshot?: MaterialScrapTabSnapshot;
  allowDuringPush?: boolean;
  prepare?: () => Promise<{ ok: boolean; message: string; data?: DocumentDetail }>;
  apply: (detail: DocumentDetail | null, isCurrent: () => boolean) => Promise<boolean | void> | boolean | void;
}
interface MaterialScrapTabSnapshot {
  accountSetKey: string;
  sessionKey: string;
  accessRevision: number;
  exists: boolean;
  dirty: boolean;
  lockedObjectId: string;
  lockReadOnly: boolean;
  lockMessage: string;
  lockCanOverride: boolean;
  dirtyRevision: number;
}
interface MaterialScrapTabReplacementResult {
  ok: boolean;
  cancelled: boolean;
  message: string;
}
interface DocumentOpenOptions {
  materialScrapDirtyAlreadyConfirmed?: boolean;
  materialScrapConfirmedSnapshot?: MaterialScrapTabSnapshot;
  materialScrapAllowDuringPush?: boolean;
}
interface EntryGroup {
  title: string;
  entries: ShellEntry[];
}
interface ShellModule {
  name: string;
  short: string;
  excluded?: boolean;
  groups: EntryGroup[];
}
interface MasterRecordState {
  id: string;
  listKey: string;
  type: string;
  title: string;
  editing: boolean;
  readOnly: boolean;
  productId: string;
  originalCode: string;
  version: number | null;
  sparsePatch: boolean;
  statusUpdating: boolean;
  saving: boolean;
  attachmentBusy: boolean;
  attachmentDirtyGroups: ProductAttachmentGroup[];
  copiedWithoutAttachments: boolean;
  maintainPermission: string;
  allowDelete: boolean;
  fields: MasterDataField[];
  form: Record<string, string>;
  originalForm: Record<string, string>;
  error: string;
}
import { resetProductionAttempts } from "../services/productionRetry";
const session = useSessionStore();
watch(() => [session.accountSetId.value, session.masterDataSessionKey.value, session.loginEpoch.value,
  session.permissionCodes.value.join("|")], resetProductionAttempts, {flush:"sync"});
const tabs = useTabStore();
// Master record tabs append a record code or timestamp after a colon. Layouts belong to the page.
provide("erp-table-layout-page", computed(() => `${tabs.activeTab.value.kind}:${tabs.activeTab.value.id.split(":", 1)[0]}`));
const preferences = usePreferenceStore();
const outboundTabId = "sales-out-form";
const outboundDocumentType = ("sales" + "Out") as OpenableDocumentType;
const salesReturnTabId = "sales-return-form";
const salesQuoteTabId = "sales-quote-form";
const deliveryNoticeTabId = "delivery-notice-form";
const purchaseOrderTabId = "purchase-order-form";
const purchaseInTabId = "purchase-in-form";
const purchaseRequisitionTabId = "purchase-requisition-form";
const cashTransferTabId = "cash-transfer-form";
const purchaseReturnTabId = "purchase-return-form";
const materialIssueTabId = "material-issue-form";
const materialReturnTabId = "material-return-form";
const materialScrapTabId = "material-scrap-form";
const productInTabId = "product-in-form";
const bomFormTabId = "bom-form";
const productionPlanTabId = "production-plan-form";
const productionTaskTabId = "production-task-form";
const outsourcingWorkOrderTabId = "outsourcing-work-order-form";
const outsourcingIssueTabId = "outsourcing-issue-form";
const outsourcingReceiptTabId = "outsourcing-receipt-form";
const outsourcingReturnTabId = "outsourcing-return-form";
const outsourcingScrapTabId = "outsourcing-scrap-form";
const otherStockInTabId = "other-in-form";
const otherStockOutTabId = "other-out-form";
const stockTransferTabId = "stock-transfer-form";
const stockCountTabId = "stock-count-form";
const stockCountGainTabId = "stock-count-gain-form";
const stockCountLossTabId = "stock-count-loss-form";
const masterDataImportTabId = "master-data-import";
const numberingRuleSettingsTabId = "numbering-rule-settings";
const stockAlertProductContext = ref<StockAlertProductContext | null>(null);
const masterRecords = reactive<Record<string, MasterRecordState>>({});
const activeMasterRecord = computed(() => masterRecords[tabs.activeTabId.value] ?? null);
const activeReportDefinition = computed(() => tabs.activeTab.value.kind === "report"
  ? reportDefinitionForEntryId(tabs.activeTabId.value)
  : null);
const activeMasterRecordDirty = computed(() => Boolean(tabs.activeTab.value?.dirty));
const canMaintainActiveMasterRecord = computed(() => {
  const record = activeMasterRecord.value;
  return Boolean(record && canMaintainMasterRecord(record));
});
tabs.onBeforeClose((tab) => {
  if (tab.id === materialScrapTabId) {
    if (!materialScrapInternalRollbackClose) {
      materialScrapOpenRequestSerial += 1;
    }
    resetMaterialScrapRuntime(currentMaterialScrapAccountSetKey());
  }
  const type = documentTypeByFormTabId(tab.id);
  if (type && tab.lockedObjectId && !(tab.id === materialScrapTabId && materialScrapInternalRollbackClose)) {
    void releaseDocumentLock(type, tab.lockedObjectId);
  }
  if (masterRecords[tab.id]) {
    delete masterRecords[tab.id];
  }
});
const salesOrderFormRef = ref<InstanceType<typeof SalesOrderForm> | null>(null);
const salesQuoteFormRef = ref<InstanceType<typeof SalesQuoteForm> | null>(null);
const deliveryNoticeFormRef = ref<InstanceType<typeof DeliveryNoticeForm> | null>(null);
const outboundFormRef = ref<InstanceType<typeof SalesOutForm> | null>(null);
const salesReturnFormRef = ref<InstanceType<typeof SalesReturnForm> | null>(null);
const purchaseOrderFormRef = ref<InstanceType<typeof PurchaseOrderForm> | null>(null);
const purchaseInFormRef = ref<InstanceType<typeof PurchaseInForm> | null>(null);
const purchaseRequisitionFormRef = ref<InstanceType<typeof PurchaseRequisitionForm> | null>(null);
const cashTransferFormRef = ref<InstanceType<typeof CashTransferForm> | null>(null);
const purchaseReturnFormRef = ref<InstanceType<typeof PurchaseReturnForm> | null>(null);
const materialIssueFormRef = ref<InstanceType<typeof MaterialIssueForm> | null>(null);
const materialReturnFormRef = ref<InstanceType<typeof MaterialReturnForm> | null>(null);
const materialScrapFormRef = ref<InstanceType<typeof MaterialScrapForm> | null>(null);
const materialScrapPushInFlight = ref(false);
const materialScrapReplacementInFlight = ref(false);
const materialScrapOverrideInFlight = ref(false);
const materialScrapMutationInFlight = materialScrapSharedBusy;
let materialScrapOpenRequestSerial = 0;
let materialScrapReplacementPendingCount = 0;
let materialScrapInternalRollbackClose = false;
let materialScrapReplacementQueue: Promise<void> = Promise.resolve();
const productInFormRef = ref<InstanceType<typeof ProductInForm> | null>(null);
const bomFormRef = ref<InstanceType<typeof BomForm> | null>(null);
const productionPlanFormRef = ref<InstanceType<typeof ProductionPlanForm> | null>(null);
const productionTaskFormRef = ref<InstanceType<typeof ProductionTaskForm> | null>(null);
const outsourcingWorkOrderFormRef = ref<InstanceType<typeof OutsourcingDocumentForm> | null>(null);
const outsourcingIssueFormRef = ref<InstanceType<typeof OutsourcingDocumentForm> | null>(null);
const outsourcingReceiptFormRef = ref<InstanceType<typeof OutsourcingDocumentForm> | null>(null);
const outsourcingReturnFormRef = ref<InstanceType<typeof OutsourcingDocumentForm> | null>(null);
const outsourcingScrapFormRef = ref<InstanceType<typeof OutsourcingDocumentForm> | null>(null);
const otherStockInFormRef = ref<InstanceType<typeof OtherStockInForm> | null>(null);
const otherStockOutFormRef = ref<InstanceType<typeof OtherStockOutForm> | null>(null);
const stockTransferFormRef = ref<InstanceType<typeof StockTransferForm> | null>(null);
const stockCountFormRef = ref<InstanceType<typeof StockCountForm> | null>(null);
const stockCountGainFormRef = ref<InstanceType<typeof StockCountForm> | null>(null);
const stockCountLossFormRef = ref<InstanceType<typeof StockCountForm> | null>(null);
const masterDataImportPageRef = ref<InstanceType<typeof MasterDataImportPage> | null>(null);
const masterDataImportCommitting = ref(false);
const loginPageRef = ref<InstanceType<typeof LoginPage> | null>(null);
const passwordChangeDialogRef = ref<InstanceType<typeof PasswordChangeDialog> | null>(null);
const shellSession = useShellSession({ loginPageRef, passwordChangeDialogRef });
function protectDirtyTabsOnRefresh(event: BeforeUnloadEvent) {
  if (!masterDataImportCommitting.value && !tabs.tabs.value.some((tab) => Boolean(tab.dirty))) {
    return;
  }
  event.preventDefault();
  event.returnValue = "";
}
onMounted(() => window.addEventListener("beforeunload", protectDirtyTabsOnRefresh));
onBeforeUnmount(() => window.removeEventListener("beforeunload", protectDirtyTabsOnRefresh));
const activePasswordPolicy = shellSession.activePasswordPolicy;
const loginAccountSets = shellSession.loginAccountSets;
const accountSets = shellSession.accountSets;
const isAuthenticated = shellSession.isAuthenticated;
const requisitionCache = {
  value:"",
  available:()=>isAuthenticated.value && tabs.tabs.value.some(tab=>tab.id===purchaseRequisitionTabId)
};
watch([session.masterDataSessionKey,session.accountSetId,session.loginEpoch,isAuthenticated,
  requisitionCache.available,()=>session.permissionCodes.value.join()],()=>{
  requisitionCache.value="";
},{flush:"sync"});
const loginPageMessage = shellSession.loginPageMessage;
const handleLoginSuccess = shellSession.handleLoginSuccess;
function logoutCurrentUser() {
  if (masterDataImportCommitting.value) return notifyMasterDataImportNavigationBlocked();
  return shellSession.logoutCurrentUser();
}
const handlePasswordChanged = shellSession.handlePasswordChanged;
const keyword = ref("");
const pendingTodosByList = reactive<Record<string, PendingTodoContext>>({});
let pendingTodoRevision = 0;
const activePendingTodo = computed(() => pendingTodosByList[tabs.activeTabId.value] ?? null);
const selectedAccountSetCode = ref(session.accountSetCode.value);
const accountSetSwitching = ref(false);
const accountSetSwitchMessage = ref("");
watch(materialScrapSharedDirty, (dirty) => {
  const tab = tabs.tabs.value.find((item) => item.id === materialScrapTabId);
  if (tab) tab.dirty = dirty;
}, { flush: "sync" });
const activeModuleName = ref("销售管理");
const modulePanelOpen = ref(false);
const navCollapsed = ref(window.matchMedia("(max-width: 1060px)").matches);
const modulePanel = ref<HTMLElement | null>(null);
const userMenu = ref<HTMLDetailsElement | null>(null);
const tenantMenu = ref<HTMLDetailsElement | null>(null);
const workTabs = ref<HTMLElement | null>(null);
const savedProductFilters = ref<ProductFilters>();
const recentIds = ref<string[]>([]);
const recentTabs = computed(() => recentIds.value.flatMap(id => tabs.tabs.value.filter(tab => tab.id === id)));
watch(tabs.activeTabId, id => {
  if (id !== "home" && showInNavigation(id) && isAuthenticated.value) {
    recentIds.value = [id, ...recentIds.value.filter(other => other !== id)].slice(0, 3);
  }
  workTabs.value?.querySelector(".work-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}, { flush: "post" });
const suppressNavigationUntil = ref(0);
const formMessage = ref("");
const highlightedSourceBillNo = ref("");
const highlightedSourceLineNo = ref<number | null>(null);
const printTemplates = ref<PrintTemplateConfig[]>([]);
const printTemplateEdited = ref(false);
const printTemplateMessage = ref("");
const printTemplateForm = reactive<PrintTemplateConfig>({ ...defaultPrintTemplateForm });
const typedModuleCatalog = moduleCatalog as unknown as ShellModule[];
const typedExcludedModules = excludedModules as unknown as ShellModule[];
const visibleModules = [...typedModuleCatalog, ...typedExcludedModules];
const activeModule = computed(() => visibleModules.find((module) => module.name === activeModuleName.value) ?? typedModuleCatalog[0]);
const partnerEntries = computed(() => typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries))
  .filter(e => ["customer-material-price", "supplier-material-price"].includes(e.id)));
const partnerTab = (id: string) => tabs.tabs.value.find(tab => tab.id === id);
const partnerManage = (id: string) => session.hasPermission(id === "customer-material-price"
  ? "master.customerMaterialPrice.manage" : "master.supplierMaterialPrice.manage");
function markPartnerDirty(id: string, value: boolean) {
  const tab = partnerTab(id);
  if (tab) tab.dirty = value;
}
watch(() => [session.accountSetId.value, session.masterDataSessionKey.value,
  ...partnerEntries.value.map(entry => partnerManage(entry.id))], (next, previous) => {
  partnerEntries.value.forEach((entry, index) => {
    if (next[0] !== previous[0] || next[1] !== previous[1] || next[index + 2] !== previous[index + 2])
      markPartnerDirty(entry.id, false);
  });
}, { flush: "sync" });
watch(() => JSON.stringify(session.permissionCodes.value), () => {
  for (const entry of partnerEntries.value) {
    if (partnerTab(entry.id) && !canOpenEntry(entry)) tabs.closeNow(entry.id);
  }
});
const fitmentTab = computed(() => tabs.tabs.value.find(tab => tab.id === "product-fitment"));
const fitmentAllowed = computed(() => session.hasPermission(fitmentPermissions.read) || session.hasPermission(fitmentPermissions.manage));
const fitmentSelection = ref<{ id: string; code: string }>();
function markRecordFitmentDirty(recordId: string, value: boolean) {
  const tab = tabs.tabs.value.find(item => item.id === recordId);
  if (!tab || (!value && !tab.discardOnLeave)) return;
  tab.discardOnLeave = value ? "放弃未保存的适配修改？" : undefined;
  tab.dirty = value;
}
function markFitmentDirty(value: boolean) {
  if (fitmentTab.value) fitmentTab.value.dirty = value;
}
watch([fitmentTab, fitmentAllowed, session.accountSetId, session.masterDataSessionKey, () => session.hasPermission(fitmentPermissions.manage)], () => {
  fitmentSelection.value = undefined;
  markFitmentDirty(false);
  if (!fitmentAllowed.value && fitmentTab.value) tabs.closeNow("product-fitment");
});
async function openFitment(row: Record<string, unknown>) {
  const entry = typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries)).find(e => e.id === "product-fitment");
  if (!entry || !fitmentAllowed.value) return;
  await openEntry(entry);
  if (fitmentTab.value && !fitmentTab.value.dirty) fitmentSelection.value = { id: String(row.id), code: String(row.code) };
}
const fitmentPage = ref<InstanceType<typeof ProductFitmentPage> | null>(null);
const importRevisions = ref<Record<string,number>>({});
function refreshImportedList(key:string) {
  if (key === "product-fitment") fitmentPage.value?.refresh();
  else importRevisions.value[key] = (importRevisions.value[key] ?? 0) + 1;
}
const importAccess = computed(() => [session.hasPermission("master.data.manage"), session.hasPermission(fitmentPermissions.manage),
  partnerManage("customer-material-price"), partnerManage("supplier-material-price")]);
watch([session.loginEpoch, session.accountSetId, session.masterDataSessionKey, isAuthenticated, () => importAccess.value.join()], () => {
  masterDataImportPageRef.value?.clearSession();
  masterDataImportCommitting.value = false;
  if (!importAccess.value.some(Boolean)) tabs.closeNow(masterDataImportTabId);
}, { flush: "sync" });
watch(tabs.activeTabId, id => {
  if (masterDataImportCommitting.value && id !== masterDataImportTabId) notifyMasterDataImportNavigationBlocked();
}, { flush: "sync" });
const hasMasterDataImportTab = computed(() => tabs.tabs.value.some((tab) => tab.id === masterDataImportTabId));
const hasNumberingRuleSettingsTab = computed(() => tabs.tabs.value.some((tab) => tab.id === numberingRuleSettingsTabId));
const activeEntryGroups = computed(() => activeModule.value.groups
  .map((group) => ({ ...group, entries: group.entries.filter(canShowEntry) }))
  .filter((group) => group.entries.length > 0));
const homeSearchGroups = computed(() => isAuthenticated.value && session.masterDataSessionKey.value && !accountSetSwitching.value
  ? searchHomeNavigation(typedModuleCatalog, keyword.value, canShowEntry) : []);
const authorizedHomePendingTodos = computed(() => {
  if (!isAuthenticated.value || !session.masterDataSessionKey.value) return [];
  const entries = typedModuleCatalog.flatMap((module) => module.groups.flatMap((group) => group.entries));
  return homePendingTodoDefinitions.flatMap((todo) => {
    const entry = entries.find((candidate) => candidate.id === todo.entryId);
    return entry && isImplementedHomeEntry(entry) && canOpenEntry(entry) ? [{ ...todo, entry }] : [];
  });
});
const homeSessionContext = computed(() => JSON.stringify([
  isAuthenticated.value, session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value,
  session.permissionCodes.value, accountSetSwitching.value
]));
const openSourceTraceWindow = useSourceTraceWindows(() => homeSessionContext.value);
const { states: homePendingTodoStates } = useHomePendingTodos({
  isActive: () => isAuthenticated.value && Boolean(session.masterDataSessionKey.value) && !accountSetSwitching.value && tabs.activeTabId.value === "home",
  contextKey: () => homeSessionContext.value,
  definitions: () => authorizedHomePendingTodos.value
});
watch(homeSessionContext, () => {
  keyword.value = "";
  recentIds.value = [];
  savedProductFilters.value = undefined;
  for (const listKey of Object.keys(pendingTodosByList)) delete pendingTodosByList[listKey];
}, { flush: "sync" });
watch(session.masterDataSessionKey, closeShellMenus);
watch(session.masterDataSessionKey, clearDocumentSessionState, { flush: "sync" });
tabs.onBeforeClose((tab) => {
  if (tab.id === "product-master-list") savedProductFilters.value = undefined;
  delete pendingTodosByList[tab.id];
});
const homeCreateEntries = computed(() => {
  const entries = typedModuleCatalog.flatMap(module => module.groups.flatMap(group => group.entries));
  return [purchaseOrderTabId, "sales-order-form"].flatMap(id => {
    const entry = entries.find(candidate => candidate.id === id);
    if (!entry || !canShowEntry(entry) || tabs.tabs.value.some(tab => tab.id === id)) return [];
    return hasDocumentPermission(session.hasPermission, documentPermissionTypeByTabId(id), "create") ? [entry] : [];
  });
});
const homeQuickGroups = computed(() => typedModuleCatalog
  .map((module) => ({
    module: module.name,
    entries: module.groups
      .flatMap((group) => group.entries)
      .filter(canShowEntry)
      .slice(0, 6)
  }))
  .filter((group) => group.entries.length > 0)
  .slice(0, 8));
const pageSubtitle = computed(() => {
  if (tabs.activeTab.value.kind === "report") {
    return "查询条件、结果表、列设置和打印/引出入口在统一工作区内承载。";
  }
  if (tabs.activeTab.value.kind === "form") {
    return "单头字段、分录表格、保存/审核动作和未保存状态使用同一外壳。";
  }
  return "列表工具栏、批量动作、选中态、锁定态和分页预留在同一范式内。";
});
const enabledPrintRoles = ref<string[]>([]);
const printRoleOptions = computed(() => [...new Set([
  ...enabledPrintRoles.value, printTemplateForm.roleCode, session.userRoleCode.value
].filter(Boolean))]);
const printTypes = ref(printTemplateDocumentTypes);
const printDocumentOptions = computed(() => printTypes.value.map((document) => {
  const templates = printTemplates.value.filter((template) => template.documentType === document.documentType);
  return preferredPrintTemplate(templates)
    ?? (canManagePrintTemplates.value ? templates[0] : undefined)
    ?? { ...defaultPrintTemplateForm, ...document };
}));
const currentDocumentTemplates = computed(() => {
  const rows = printTemplates.value.filter((item) => item.documentType === printTemplateForm.documentType);
  return rows.length ? rows : [printTemplateForm];
});
const activeTemplateDefault = computed(() => currentDocumentTemplates.value.some(row =>
  row.templateCode === printTemplateForm.templateCode && row.isDefault && row.enabled));
const activePrintTemplateTitle = computed(() => printTypes.value.find((template) => template.documentType === printTemplateForm.documentType)?.documentTitle ?? printTemplateForm.documentTitle);
const canManagePrintTemplates = computed(() => session.hasPermission("system.print_template.manage"));
let printLoadEpoch = 0;
let printSaveRequest = 0;
const printTemplateSaving = ref(false);
const printBusy = computed(() => printTemplateSaving.value || accountSetSwitching.value || !canManagePrintTemplates.value);
const printTemplatesReady = computed(() => printTemplates.value.some(row =>
  row.documentType === printTemplateForm.documentType && row.templateCode === printTemplateForm.templateCode));
let printRequest: AbortController | undefined;
function newPrintRequest() {
  printRequest?.abort();
  printRequest = new AbortController();
  return printRequest.signal;
}
watch(() => [
  session.masterDataSessionKey.value,
  session.accountSetId.value || session.accountSetCode.value,
  session.userRoleCode.value,
  canManagePrintTemplates.value
], () => {
  printRequest?.abort();
  printLoadEpoch++;
  if (!canManagePrintTemplates.value) tabs.closeNow("print-template-settings");
  printSaveRequest++;
  printTemplateSaving.value = false;
  printTypes.value = printTemplateDocumentTypes;
  enabledPrintRoles.value = [];
  printTemplates.value = [];
  printTemplateEdited.value = false;
  printTemplateMessage.value = "";
  for (const key of ["version","isBuiltin","hasDraft","publishedRevisionNo","draftRevisionNo","editLayout"] as const) delete printTemplateForm[key];
  Object.assign(printTemplateForm, defaultPrintTemplateForm);
}, { flush: "sync" });
const canManageRolePermissions = computed(() => session.hasPermission("system.role_permission.manage"));
const canManageSecuritySettings = computed(() => session.hasPermission("system.security.manage"));
const canManageNotificationProviderSettings = computed(() => session.hasPermission("system.notification_provider.manage"));
const canManageNumberingRules = computed(() => session.hasPermission("system.numbering_rule.manage"));
const isAdminUser = computed(() => session.isPlatformAdmin.value || session.hasPermission("system.account_set.manage"));
const currentAccountSet = computed(() => accountSets.value.find((accountSet) => accountSet.code === session.accountSetCode.value) ?? null);
const currentAccountSetStatus = computed(() => {
  const accountSet = currentAccountSet.value;
  const environment = accountSet?.environment || session.accountSetEnvironment.value || "未标记环境";
  const initialized = accountSet?.initialized ?? session.accountSetInitialized.value;
  return `${environment} / ${initialized ? "已初始化" : "未初始化"}`;
});
let documentPermissionRevision = 0;
let documentAppUnmounted = false;
const documentOpenSerials = new Map<string, number>();
const documentAcquireSerials = new Map<string, number>();
watch(() => [session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value, JSON.stringify(session.permissionCodes.value)], () => {
  documentPermissionRevision += 1;
}, { flush: "sync" });
onBeforeUnmount(() => { documentAppUnmounted = true; documentPermissionRevision += 1; });
function documentPermissionTypeByTabId(tabId: string): string {
  const existing = documentTypeByFormTabId(tabId) || documentTypeByListTabId(tabId);
  if (existing) return existing;
  const special: Record<string, string> = {
    "purchase-requisition-form": "purchaseRequisition", "purchase-requisition-list": "purchaseRequisition",
    "production-plan-form": "productionPlan", "production-plan-list": "productionPlan",
    "production-task-form": "productionTask", "production-task-form-list": "productionTask",
    "outsourcing-work-order-form": "outsourcingWorkOrder", "outsourcing-work-order-list": "outsourcingWorkOrder",
    "outsourcing-issue-form": "outsourcingIssue", "outsourcing-issue-list": "outsourcingIssue",
    "outsourcing-receipt-form": "outsourcingIn", "outsourcing-receipt-list": "outsourcingIn",
    "outsourcing-return-form": "outsourcingReturn", "outsourcing-return-list": "outsourcingReturn",
    "outsourcing-scrap-form": "outsourcingScrap", "outsourcing-scrap-list": "outsourcingScrap"
  };
  return special[tabId] || "";
}
const activeDocumentReadAllowed = computed(() => {
  const id = tabs.activeTab.value.id;
  if (id === "bom-query") return typedModuleCatalog.some(m => m.groups.some(g => g.entries.some(e => e.id === id && canOpenEntry(e))));
  if (["bom-form", "bom-list"].includes(id) && !session.hasPermission("master.data.manage")) return false;
  const delivery = deliveryPolicyForEntry(id);
  if (delivery && !delivery.accessible) return false;
  const reportTypes: Record<string, string> = {
    "purchase-order-tracking": "purchaseOrder", "purchase-summary-report": "purchaseOrder", "kit-analysis-list": "productionTask", "task-track-report": "productionTask"
  };
  const type = documentPermissionTypeByTabId(tabs.activeTab.value.id) || reportTypes[tabs.activeTab.value.id];
  return !type || hasDocumentPermission(session.hasPermission, type, "read");
});
function documentDeliveryPolicy(type: string) {
  const entry = typedModuleCatalog.flatMap((module) => module.groups.flatMap((group) => group.entries))
    .find((candidate) => documentPermissionTypeByTabId(candidate.id) === type);
  return entry ? deliveryPolicyForEntry(entry.id) : undefined;
}
function captureDocumentAccess(type: string, action: DocumentPermissionAction = "read", openKey?: string) {
  const revision = documentPermissionRevision;
  const allowed = documentDeliveryPolicy(type)?.accessible !== false && hasDocumentPermission(session.hasPermission, type, action);
  const serial = openKey ? (documentOpenSerials.get(openKey) || 0) + 1 : 0;
  if (openKey) documentOpenSerials.set(openKey, serial);
  return () => allowed && !documentAppUnmounted && revision === documentPermissionRevision
    && hasDocumentPermission(session.hasPermission, type, action)
    && (!openKey || documentOpenSerials.get(openKey) === serial);
}
const activeLockReadOnly = computed(() => Boolean(tabs.activeTab.value.lockReadOnly));
const activeLockMessage = computed(() => tabs.activeTab.value.lockMessage ?? "");
const activeLockCanOverride = computed(() => Boolean(tabs.activeTab.value.lockCanOverride)
  && session.hasPermission("document.lock.override")
  && hasDocumentPermission(session.hasPermission, documentTypeByFormTabId(tabs.activeTab.value.id), "lock"));
const materialScrapConcurrentOperationInFlight = computed(() => (
  accountSetSwitching.value
  || materialScrapMutationInFlight.value
  || materialScrapReplacementInFlight.value
  || materialScrapPushInFlight.value
  || materialScrapOverrideInFlight.value
));
const materialScrapFormLocked = computed(() => activeLockReadOnly.value || materialScrapConcurrentOperationInFlight.value);
const materialScrapFormLockMessage = computed(() => {
  if (accountSetSwitching.value) return "正在切换账套，材料报废单暂不可操作。";
  if (materialScrapMutationInFlight.value) return "材料报废单操作正在处理中，请等待最终结果。";
  if (materialScrapReplacementInFlight.value) return "正在切换材料报废单，请等待页面加载完成。";
  if (materialScrapPushInFlight.value) return "正在下推生成材料报废单，请等待最终结果。";
  if (materialScrapOverrideInFlight.value) return "正在取得材料报废单编辑锁，请等待最终结果。";
  return activeLockMessage.value;
});
const materialScrapCanOverrideLock = computed(() => (
  activeLockReadOnly.value
  && activeLockCanOverride.value
  && !materialScrapConcurrentOperationInFlight.value
));
const isSalesOrderForm = computed(() => tabs.activeTab.value.id === "sales-order-form");
const isSalesQuoteForm = computed(() => tabs.activeTab.value.id === salesQuoteTabId);
watch(() => session.accountSetCode.value, (code) => {
  selectedAccountSetCode.value = code;
  stockAlertProductContext.value = null;
});
function downstreamReverseImpact(doc: DownstreamDocumentRef) {
  const qty = formatQty(doc.qty);
  if (doc.type === "purchaseIn") {
    return `反审核将冲销${"采购"}${"入库"}库存流水，并回退源${"采购"}${"订单"}已入库数量 ${qty}。`;
  }
  return `反审核将冲销销售${"出库"}库存流水，并回退源销售订单已${"出库"}数量 ${qty}。`;
}
function downstreamRedReverseImpact(doc: DownstreamDocumentRef) {
  const qty = formatQty(doc.qty);
  if (doc.type === "purchaseIn") {
    return `红冲将生成负数${"采购"}${"入库"}草稿；审核红字单后回退源${"采购"}${"订单"}已入库数量 ${qty}。`;
  }
  return `红冲将生成负数销售${"出库"}草稿；审核红字单后回退源销售订单已${"出库"}数量 ${qty}。`;
}
function scrollHighlightedSourceLineIntoView() {
  if (!highlightedSourceLineNo.value) {
    return;
  }
  const target = document.querySelector<HTMLElement>(`.entry-table tr[data-line-no="${highlightedSourceLineNo.value}"]`);
  target?.scrollIntoView({ block: "center", behavior: "smooth" });
}
function downstreamTypeLabel(type: OpenableDocumentType) {
  return openableDocumentTarget(type).title;
}
function downstreamDocTestId(index: number) {
  return index === 0 ? "downstream-doc-open" : `downstream-doc-open-${index + 1}`;
}
function entryPasteCandidateTestId(lineIndex: number, code: string) {
  return `entry-paste-candidate-${lineIndex + 1}-${code}`;
}
function dismissOutsideMenus(event: Event) {
  const target = event.target as Element;
  if (!target.closest(".navigation-zone")) closeNavigation();
  for (const menu of [tenantMenu.value, userMenu.value]) {
    if (menu?.open && !menu.contains(target)) menu.open = false;
  }
}
function closeShellMenus() {
  closeNavigation();
  if (tenantMenu.value) tenantMenu.value.open = false;
  if (userMenu.value) userMenu.value.open = false;
}
function focusModulePanel(name: string) {
  selectModule(name);
  void nextTick(() => {
    const panel = modulePanel.value;
    (panel?.querySelector<HTMLButtonElement>(".entry-name") ?? panel?.querySelector<HTMLButtonElement>(".shell-icon-button"))?.focus();
  });
}
function selectModule(name: string) {
  if (Date.now() < suppressNavigationUntil.value) {
    return;
  }
  if (userMenu.value) userMenu.value.open = false;
  if (tenantMenu.value) tenantMenu.value.open = false;
  activeModuleName.value = name;
  modulePanelOpen.value = true;
}
function openHomeSearchEntry(entry: ShellEntry) {
  if (!isAuthenticated.value || !session.masterDataSessionKey.value || accountSetSwitching.value || !isImplementedHomeEntry(entry) || !canOpenEntry(entry)) return;
  keyword.value = "";
  void openEntry(entry);
}

function openHomePendingTodo(todo: HomePendingTodoDefinition) {
  if (accountSetSwitching.value) return;
  const authorized = authorizedHomePendingTodos.value.find((item) => item.listKey === todo.listKey);
  if (!authorized || homePendingTodoStates.value[todo.listKey]?.forbidden) return;
  void openEntry({ ...authorized.entry, id: authorized.listKey, mode: "list", dirty: false }, null, {
    label: authorized.label,
    revision: ++pendingTodoRevision
  });
}

async function openEntry(entry: ShellEntry, stockAlertProduct: StockAlertProductContext | null = null, pendingTodo: PendingTodoContext | null = null) {
  if (!canOpenEntry(entry)) {
    return;
  }
  if (entry.id==="production-task-form" && entry.mode==="form" && session.hasPermission("production.task.create")) {
    modulePanelOpen.value=false;
    await openCreateListRecord({listKey:"production-plan-list"});
    return;
  }
  if (entry.id === stockAlertListEntry.id) {
    stockAlertProductContext.value = stockAlertProduct;
  }
  const documentType = documentPermissionTypeByTabId(entry.id);
  const documentReadOnlyEntry = entry.mode === "form" && documentType && !hasDocumentPermission(session.hasPermission, documentType, "create");
  const effectiveEntry = documentReadOnlyEntry ? { ...entry, mode: "list" as WorkTabKind, dirty: false } : entry;
  activeModuleName.value = effectiveEntry.module;
  const isQuery = effectiveEntry.mode === "list" || effectiveEntry.mode === "report";
  const id = effectiveEntry.mode === "list" && effectiveEntry.id !== "purchase-order-tracking" && !effectiveEntry.id.endsWith("-list") && !effectiveEntry.id.endsWith("-report") ? `${effectiveEntry.id}-list` : effectiveEntry.id;
  if (effectiveEntry.mode === "form" && id === materialScrapTabId) {
    const replacement = await openNewMaterialScrapDocument({
      title: effectiveEntry.label,
      module: effectiveEntry.module,
      nextAction: "继续会新建空白材料报废单"
    });
    if (replacement.ok) {
      modulePanelOpen.value = false;
      suppressNavigationUntil.value = Date.now() + 250;
    }
    return;
  }
  const previousPendingTodo = pendingTodosByList[id];
  if (effectiveEntry.mode === "list") {
    if (pendingTodo) pendingTodosByList[id] = pendingTodo;
    else delete pendingTodosByList[id];
  }
  const opened = tabs.openTab({
    id,
    title: isQuery && !effectiveEntry.label.includes("表") && !effectiveEntry.label.includes("查询") ? `${effectiveEntry.label}列表` : effectiveEntry.label,
    module: effectiveEntry.module,
    kind: effectiveEntry.mode,
    dirty: effectiveEntry.mode === "form" ? effectiveEntry.dirty : false
  });
  if (!opened && effectiveEntry.mode === "list") {
    if (previousPendingTodo) pendingTodosByList[id] = previousPendingTodo;
    else delete pendingTodosByList[id];
  }
  if (opened && effectiveEntry.mode === "form") {
    void nextTick().then(() => startNewModuleDocument(effectiveEntry.id));
  }
  if (opened && effectiveEntry.id === "print-template-settings") {
    void loadPrintTemplates();
  }
  modulePanelOpen.value = false;
  suppressNavigationUntil.value = Date.now() + 250;
}

function openActiveProductStockAlert() {
  const record = activeMasterRecord.value;
  if (!record || record.type !== "product" || !record.originalCode || record.statusUpdating || record.saving || record.attachmentBusy
    || !session.hasPermission("inventory.stock.view")) return;
  void openEntry(stockAlertListEntry, {
    productCode: record.originalCode,
    productName: record.originalForm.name || record.form.name
  });
}

function openQueryEntry(entry: ShellEntry) {
  openEntry(entry.mode === "report" ? entry : { ...entry, mode: "list" });
}

const poolRef=ref<InstanceType<typeof VendorPool>|null>(null);
async function openReportSourceDocument(payload: ReportSourceOpenRequest) {
  if (!payload.type || !payload.billNo) {
    return;
  }
  if (payload.type==="outsourcingReceipt") {
    if (confirmDirtyTabReplacement(outsourcingReceiptTabId,"打开委外入库单"))
      await openCreateListRecord({listKey:"outsourcing-receipt-list",row:{billNo:payload.billNo}});
    return;
  }
  if (payload.type==="outsourcingMaterialReturn") {
    const entry=typedModuleCatalog.flatMap(m=>m.groups.flatMap(g=>g.entries)).find(e=>e.id==="outsourcing-material-return-list");
    if (!entry || !canOpenEntry(entry) || accountSetSwitching.value) return;
    const account=session.masterDataSessionKey.value;
    await openEntry(entry);
    await nextTick();
    if (account===session.masterDataSessionKey.value && tabs.activeTabId.value===entry.id)
      await poolRef.value?.openReturn(payload.billNo);
    return;
  }
  const targetTabId = payload.type === outboundDocumentType
    ? outboundTabId
    : openableDocumentTarget(payload.type).tabId;
  if (!confirmDirtyTabReplacement(targetTabId, `继续会打开来源单 ${payload.billNo}`)) {
    return;
  }
  void openDocumentFromModule({
    type: payload.type,
    billNo: payload.billNo,
    sourceLineNo: payload.sourceLineNo
  });
}

async function pushMaterialScrapFromIssue(payload: { issueBillNo: string; expectedVersion?: string }) {
  const sourceCurrent = captureDocumentAccess("materialIssue");
  const targetCurrent = captureDocumentAccess("materialScrap", "create");
  const current = () => sourceCurrent() && targetCurrent();
  if (!current()) return;
  const issueBillNo = payload.issueBillNo.trim();
  if (!issueBillNo || materialScrapPushInFlight.value) {
    return;
  }
  if (
    accountSetSwitching.value
    || materialScrapMutationInFlight.value
    || materialScrapReplacementInFlight.value
    || materialScrapOverrideInFlight.value
  ) {
    const message = "材料报废单正在保存、预览、切换账套/单据或取得编辑锁，完成后才能再次下推。";
    formMessage.value = message;
    materialIssueFormRef.value?.setMessage(message);
    return;
  }
  materialScrapPushInFlight.value = true;
  try {
    if (!confirmDirtyTabReplacement(materialScrapTabId, `继续会由生产领料单 ${issueBillNo} 生成并打开新的材料报废草稿`)) {
      return;
    }
    const confirmedSnapshot = snapshotMaterialScrapTab();
    if (!current()) return;
    const result = await pushDownMaterialIssueScrap(issueBillNo,payload.expectedVersion);
    if (!current()) return;
    if (!result.ok) {
      const message = result.message || "生产领料单下推材料报废失败。";
      formMessage.value = message;
      materialIssueFormRef.value?.setMessage(message,result.versionConflict);
      return;
    }
    const billNo = String(result.data?.billNo ?? "");
    if (!billNo) {
      const message = "材料报废草稿已生成，但返回单号为空。";
      formMessage.value = message;
      materialIssueFormRef.value?.setMessage(message);
      return;
    }
    materialIssueFormRef.value?.setMessage(`已下推生成材料报废草稿 ${billNo}`);
    const opened = await openMaterialScrapDocument(
      { billNo },
      {
        materialScrapDirtyAlreadyConfirmed: true,
        materialScrapConfirmedSnapshot: confirmedSnapshot,
        materialScrapAllowDuringPush: true
      }
    );
    if (!opened.ok) {
      const recoveryMessage = `材料报废草稿 ${billNo} 已生成，但当前页面未覆盖。${opened.message || "请从材料报废单列表重新打开。"}`;
      formMessage.value = recoveryMessage;
      materialIssueFormRef.value?.setMessage(recoveryMessage);
    }
  } finally {
    materialScrapPushInFlight.value = false;
  }
}

async function startNewMaterialScrapFromPage(payload: { dirtyAlreadyConfirmed: boolean }) {
  const snapshot = snapshotMaterialScrapTab();
  const dirtyAlreadyConfirmed = Boolean(payload?.dirtyAlreadyConfirmed && snapshot.dirty);
  await openNewMaterialScrapDocument({
    nextAction: "继续会在当前页面新建空白材料报废单",
    dirtyAlreadyConfirmed,
    confirmedSnapshot: dirtyAlreadyConfirmed ? snapshot : undefined
  });
}

function openMasterDataImport(payload: { listKey: string; type?: "productVehicle" | "productOe" | "customerMaterialPrice" | "supplierMaterialPrice" }) {
  if (payload.listKey.endsWith("-material-price") ? !partnerManage(payload.listKey) : !session.hasPermission(payload.listKey === "product-fitment" ? fitmentPermissions.manage : "master.data.manage")) {
    return;
  }
  const definition = masterDataImportDefinitionForList(payload.listKey,payload.type);
  if (!definition) {
    return;
  }
  const opened = tabs.openTab({
    id: masterDataImportTabId,
    title: "Excel 导入",
    module: "基础资料",
    kind: "shell",
    dirty: false
  });
  if (!opened) {
    return;
  }
  activeModuleName.value = "基础资料";
  modulePanelOpen.value = false;
  void nextTick(() => masterDataImportPageRef.value?.openForList(payload.listKey,payload.type));
}

function requestTabClose(tabId: string) {
  if (tabId === masterDataImportTabId && masterDataImportCommitting.value) {
    notifyMasterDataImportNavigationBlocked();
    return;
  }
  if (
    tabId === materialScrapTabId
    && (
      accountSetSwitching.value
      || materialScrapMutationInFlight.value
      || materialScrapReplacementInFlight.value
      || materialScrapPushInFlight.value
      || materialScrapOverrideInFlight.value
    )
  ) {
    formMessage.value = "材料报废单操作尚未完成，当前页签不能关闭。";
    return;
  }
  tabs.requestClose(tabId);
}

function closePendingTabWithoutSaving() {
  const pendingTab = tabs.pendingCloseTab.value;
  if (!pendingTab) return;
  if (pendingTab.id === masterDataImportTabId && masterDataImportCommitting.value) {
    tabs.cancelClose();
    notifyMasterDataImportNavigationBlocked();
    return;
  }
  if (
    pendingTab.id === materialScrapTabId
    && (
      accountSetSwitching.value
      || materialScrapMutationInFlight.value
      || materialScrapReplacementInFlight.value
      || materialScrapPushInFlight.value
      || materialScrapOverrideInFlight.value
    )
  ) {
    tabs.cancelClose();
    formMessage.value = "材料报废单操作尚未完成，当前页签不能关闭。";
    return;
  }
  tabs.closeNow(pendingTab.id);
}

function notifyMasterDataImportNavigationBlocked() {
  tabs.activeTabId.value = masterDataImportTabId;
  void nextTick(() => masterDataImportPageRef.value?.notifyNavigationBlocked());
}

function openMasterDataImportTargetList(listKey: string) {
  if (listKey === "product-fitment" && fitmentAllowed.value || listKey.endsWith("-material-price") && partnerManage(listKey)) {
    const entry = typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries)).find(e => e.id === listKey);
    if (entry) void openEntry(entry);
    return;
  }
  if (!session.hasPermission("master.data.manage")) {
    return;
  }
  const definition = masterDataImportDefinitionForList(listKey);
  if (!definition) {
    return;
  }
  if (definition.listKey === "bom-list") {
    const entry = typedModuleCatalog.flatMap(module => module.groups.flatMap(group => group.entries))
      .find(item => item.id === definition.listKey);
    if (entry) void openEntry(entry);
    return;
  }
  tabs.openTab({
    id: definition.listKey,
    title: `${definition.label}列表`,
    module: "基础资料",
    kind: "list",
    dirty: false
  });
  activeModuleName.value = "基础资料";
}

function openAccountSetSettings() {
  closeShellMenus();
  openEntry({
    id: "account-set-settings",
    label: "账套管理",
    module: "系统设置",
    mode: "shell",
    permission: "system.account_set.manage"
  });
}

function switchAccountSetFromMenu() {
  void requestAccountSetSwitch(selectedAccountSetCode.value);
}

function replaceAccountSets(nextAccountSets: SystemAccountSet[]) {
  shellSession.invalidateAccountRefresh();
  accountSets.value = nextAccountSets.filter(row => row.status === "READY");
  const current = nextAccountSets.find((accountSet) => accountSet.code === session.accountSetCode.value);
  if (current) {
    applyAccountSetSummary(current);
  }
}

async function requestAccountSetSwitch(accountSetCode: string) {
  if (!accountSetCode || accountSetCode === session.accountSetCode.value || accountSetSwitching.value) {
    return;
  }
  if (masterDataBatchBusy.value) {
    selectedAccountSetCode.value = session.accountSetCode.value;
    accountSetSwitchMessage.value = "基础资料批次正在执行或核实，请等待本次操作结束后切换账套。";
    return;
  }
  if (masterDataImportCommitting.value) {
    selectedAccountSetCode.value = session.accountSetCode.value;
    accountSetSwitchMessage.value = "基础资料正在确认导入，取得最终结果前不能切换账套。";
    notifyMasterDataImportNavigationBlocked();
    return;
  }
  if (
    materialScrapMutationInFlight.value
    || materialScrapReplacementInFlight.value
    || materialScrapPushInFlight.value
    || materialScrapOverrideInFlight.value
  ) {
    selectedAccountSetCode.value = session.accountSetCode.value;
    accountSetSwitchMessage.value = "材料报废单正在保存、预览、切换或下推，完成前不能切换账套。";
    formMessage.value = accountSetSwitchMessage.value;
    return;
  }
  const target = accountSets.value.find((accountSet) => accountSet.code === accountSetCode);
  if (target?.status !== "READY") return;
  const targetName = target?.name || accountSetCode;
  const dirtyTabs = tabs.tabs.value.filter((tab) => tab.id !== "home" && tab.dirty);
  const dirtySummary = dirtyTabs.slice(0, 5).map((tab) => tab.title).join("、");
  const dirtySuffix = dirtyTabs.length > 5 ? `等 ${dirtyTabs.length} 个页签` : dirtySummary;
  const confirmMessage = dirtyTabs.length > 0
    ? `当前有未保存页签：${dirtySuffix}。切换账套会关闭并刷新业务页签，未保存内容不会保留。确定切换到「${targetName}」吗？`
    : `确定切换到「${targetName}」吗？切换后当前业务页签会刷新。`;
  if (!window.confirm(confirmMessage)) {
    selectedAccountSetCode.value = session.accountSetCode.value;
    accountSetSwitchMessage.value = "已取消账套切换。";
    return;
  }
  accountSetSwitching.value = true;
  masterDataImportPageRef.value?.clearSession();
  accountSetSwitchMessage.value = "";
  const epoch = session.loginEpoch.value;
  for (const tab of [...tabs.tabs.value]) {
    const type = documentTypeByFormTabId(tab.id);
    if (type && tab.lockedObjectId && !tab.lockReadOnly) {
      const released = await releaseDocumentLock(type, tab.lockedObjectId);
      if (epoch !== session.loginEpoch.value) {
        accountSetSwitching.value = false;
        return;
      }
      if (!released.ok) {
        accountSetSwitching.value = false;
        selectedAccountSetCode.value = session.accountSetCode.value;
        accountSetSwitchMessage.value = "编辑锁释放失败，请刷新后重试。";
        return;
      }
      tab.lockedObjectId = undefined;
    }
  }
  const result = await switchCurrentAccountSet(accountSetCode);
  if (epoch !== session.loginEpoch.value) {
    accountSetSwitching.value = false;
    return;
  }
  if (result.ok) {
    try { localStorage.setItem("erp.account.changed", crypto.randomUUID()); } catch { /* focus check */ }
    reloadAfterAccountSetSwitch();
    return;
  }
  selectedAccountSetCode.value = session.accountSetCode.value;
  accountSetSwitching.value = false;
  accountSetSwitchMessage.value = result.message || "账套切换失败。";
  formMessage.value = accountSetSwitchMessage.value;
}

function applyAccountSetSummary(accountSet: SystemAccountSet) {
  const accountSetChanged = accountSet.code !== session.accountSetCode.value
    || Boolean(session.accountSetId.value && accountSet.id && accountSet.id !== session.accountSetId.value);
  if (accountSetChanged) {
    materialScrapOpenRequestSerial += 1;
    resetMaterialScrapRuntime(currentMaterialScrapAccountSetKey());
  }
  session.tenantName.value = accountSet.name;
  session.accountSetCode.value = accountSet.code;
  session.accountSetId.value = accountSet.id || "";
  session.accountSetEnvironment.value = accountSet.environment || "";
  session.accountSetInitialized.value = Boolean(accountSet.initialized);
}

function reloadAfterAccountSetSwitch() {
  tabs.resetTabsSilently();
  session.loginEpoch.value++;
  try { sessionStorage.removeItem("erp.account.job"); } catch { /* storage unavailable */ }
  tabs.activeTabId.value = "home";
  window.location.reload();
}

function startNewModuleDocument(entryId: string) {
  const type = documentPermissionTypeByTabId(entryId);
  if (type && !hasDocumentPermission(session.hasPermission, type, "create")) return;
  if (entryId === "sales-order-form") {
    salesOrderFormRef.value?.startNew();
  } else if (entryId === salesQuoteTabId) {
    salesQuoteFormRef.value?.startNew();
  } else if (entryId === deliveryNoticeTabId) {
    deliveryNoticeFormRef.value?.startNew();
  } else if (entryId === outboundTabId) {
    outboundFormRef.value?.startNew();
  } else if (entryId === salesReturnTabId) {
    salesReturnFormRef.value?.startNew();
  } else if (entryId === purchaseOrderTabId) {
    purchaseOrderFormRef.value?.startNew();
  } else if (entryId === purchaseInTabId) {
    purchaseInFormRef.value?.startNew();
  } else if (entryId === cashTransferTabId) {
    cashTransferFormRef.value?.startNew();
  } else if (entryId === purchaseReturnTabId) {
    purchaseReturnFormRef.value?.startNew();
  } else if (entryId === materialReturnTabId) {
    materialReturnFormRef.value?.startNew();
  } else if (entryId === materialIssueTabId) {
    materialIssueFormRef.value?.startNew();
  } else if (entryId === productInTabId) {
    productInFormRef.value?.startNew();
  } else if (entryId === productionTaskTabId) {
    productionTaskFormRef.value?.startNew();
  } else if (entryId === outsourcingWorkOrderTabId) {
    outsourcingWorkOrderFormRef.value?.startNew();
  } else if (entryId === outsourcingIssueTabId) {
    outsourcingIssueFormRef.value?.startNew();
  } else if (entryId === outsourcingReceiptTabId) {
    outsourcingReceiptFormRef.value?.startNew();
  } else if (entryId === outsourcingReturnTabId) {
    outsourcingReturnFormRef.value?.startNew();
  } else if (entryId === outsourcingScrapTabId) {
    outsourcingScrapFormRef.value?.startNew();
  } else if (entryId === otherStockInTabId) {
    otherStockInFormRef.value?.startNew();
  } else if (entryId === otherStockOutTabId) {
    otherStockOutFormRef.value?.startNew();
  } else if (entryId === stockTransferTabId) {
    stockTransferFormRef.value?.startNew();
  } else if (entryId === stockCountTabId) {
    stockCountFormRef.value?.startNew();
  } else if (entryId === stockCountGainTabId) {
    stockCountGainFormRef.value?.startNew();
  } else if (entryId === stockCountLossTabId) {
    stockCountLossFormRef.value?.startNew();
  }
}

async function openCreateDocumentFromList(payload: { type: OpenableDocumentType }) {
  const current = captureDocumentAccess(payload.type, "create", payload.type);
  if (!current()) return;
  const target = openableDocumentTarget(payload.type);
  if (payload.type === "materialScrap") {
    await openNewMaterialScrapDocument({
      title: target.title,
      module: target.module,
      nextAction: "继续会从材料报废列表新建空白单据"
    });
    return;
  }
  const opened = tabs.openTab({
    id: target.tabId,
    title: target.title,
    module: target.module,
    kind: "form",
    dirty: true
  });
  activeModuleName.value = target.module;
  if (opened) {
    const tab = tabs.tabs.value.find((item) => item.id === target.tabId);
    if (tab) {
      tab.dirty = true;
      tab.lockedObjectId = undefined;
      tab.lockReadOnly = false;
      tab.lockMessage = "";
      tab.lockCanOverride = false;
    }
    await nextTick();
    if (!current()) return;
    target.ref.value?.startNew();
    markActiveDirty();
  }
}

async function openCreateListRecord(payload: { listKey: string; row?: Record<string, unknown>; mode?: "copy" }) {
  if (payload.listKey==="production-task-form-list" && (!payload.row || payload.mode==="copy"))
    payload={listKey:"production-plan-list"};
  const type = documentPermissionTypeByTabId(payload.listKey);
  const revision = documentPermissionRevision;
  const current = payload.listKey === "bom-list"
    ? () => !documentAppUnmounted && revision === documentPermissionRevision && session.hasPermission("master.data.manage") && isDeliveryEntryAccessible("bom-list")
    : type ? captureDocumentAccess(type, payload.row && payload.mode !== "copy" ? "read" : "create", type) : () => true;
  if (!current()) return;
  const target = createListRecordTarget(payload.listKey);
  if (!target) {
    return;
  }
  if (
    target.tabId === purchaseRequisitionTabId
    && !confirmDirtyTabReplacement(target.tabId, payload.row ? "继续会打开列表中的采购申请单" : "继续将放弃当前未保存的采购请购内容并新建空白请购单")
  ) {
    return;
  }
  const opened = tabs.openTab({
    id: target.tabId,
    title: target.title,
    module: target.module,
    kind: "form",
    dirty: !payload.row
  });
  activeModuleName.value = target.module;
  if (opened) {
    await nextTick();
    if (!current()) return;
    target.open(payload.row, payload.mode);
    if (!payload.row) {
      markActiveDirty();
    }
  }
}

function createListRecordTarget(listKey: string) {
  if (listKey === "purchase-requisition-list") {
    return {
      tabId: purchaseRequisitionTabId,
      title: "采购申请单",
      module: "采购管理",
      open: (row?: Record<string, unknown>) => {
        const billNo = row?.billNo == null ? "" : String(row.billNo);
        if (billNo) {
          void purchaseRequisitionFormRef.value?.loadDocument(billNo);
        } else purchaseRequisitionFormRef.value?.startNew();
      }
    };
  }
  if (listKey === "bom-list") {
    return {
      tabId: bomFormTabId,
      title: "BOM维护",
      module: "生产管理",
      open: (row?: Record<string, unknown>, mode?: "copy") => {
        const id = row?.id == null ? "" : String(row.id);
        if (mode === "copy" && id) {
          void bomFormRef.value?.copyFromBom(id);
          return;
        }
        if (id) {
          void bomFormRef.value?.loadBom(id);
          return;
        }
        bomFormRef.value?.startNew();
      }
    };
  }
  if (listKey === "production-plan-list") {
    return {
      tabId: productionPlanTabId,
      title: "生产计划",
      module: "生产管理",
      open: (row?: Record<string, unknown>) => {
        const billNo = row?.billNo == null ? "" : String(row.billNo);
        if (billNo) {
          void productionPlanFormRef.value?.loadPlan(billNo);
          return;
        }
        productionPlanFormRef.value?.startNew();
      }
    };
  }
  if (listKey === "production-task-form-list") {
    return {
      tabId: productionTaskTabId,
      title: "生产任务单",
      module: "生产管理",
      open: (row?: Record<string, unknown>) => {
        const billNo = row?.billNo == null ? "" : String(row.billNo);
        if (billNo) {
          void productionTaskFormRef.value?.loadByBillNo(billNo);
          return;
        }
        productionTaskFormRef.value?.startNew();
      }
    };
  }
  if (listKey === "outsourcing-work-order-list") {
    return {
      tabId: outsourcingWorkOrderTabId,
      title: "委外加工单",
      module: "委外管理",
      open: (row?: Record<string, unknown>) => openOutsourcingForm(row, outsourcingWorkOrderFormRef.value)
    };
  }
  if (listKey === "outsourcing-issue-list") {
    return {
      tabId: outsourcingIssueTabId,
      title: "委外发料单",
      module: "委外管理",
      open: (row?: Record<string, unknown>) => openOutsourcingForm(row, outsourcingIssueFormRef.value)
    };
  }
  if (listKey === "outsourcing-receipt-list") {
    return {
      tabId: outsourcingReceiptTabId,
      title: "委外产品入库单",
      module: "委外管理",
      open: (row?: Record<string, unknown>) => openOutsourcingForm(row, outsourcingReceiptFormRef.value)
    };
  }
  if (listKey === "outsourcing-return-list") {
    return {
      tabId: outsourcingReturnTabId,
      title: "委外产品退货单",
      module: "委外管理",
      open: (row?: Record<string, unknown>) => openOutsourcingForm(row, outsourcingReturnFormRef.value)
    };
  }
  if (listKey === "outsourcing-scrap-list") {
    return {
      tabId: outsourcingScrapTabId,
      title: "委外产品报废单",
      module: "委外管理",
      open: (row?: Record<string, unknown>) => openOutsourcingForm(row, outsourcingScrapFormRef.value)
    };
  }
  return null;
}

function confirmDirtyTabReplacement(tabId: string, nextAction: string) {
  const existing = tabs.tabs.value.find((tab) => tab.id === tabId);
  return !existing?.dirty || window.confirm(`${existing.title}有未保存内容，${nextAction}。确定继续吗？`);
}

function snapshotMaterialScrapTab(): MaterialScrapTabSnapshot {
  const tab = tabs.tabs.value.find((item) => item.id === materialScrapTabId);
  return {
    accountSetKey: currentMaterialScrapAccountSetKey(),
    sessionKey: session.masterDataSessionKey.value,
    accessRevision: documentPermissionRevision,
    exists: Boolean(tab),
    dirty: Boolean(tab?.dirty),
    lockedObjectId: String(tab?.lockedObjectId ?? ""),
    lockReadOnly: Boolean(tab?.lockReadOnly),
    lockMessage: String(tab?.lockMessage ?? ""),
    lockCanOverride: Boolean(tab?.lockCanOverride),
    dirtyRevision: materialScrapSharedDirtyRevision.value
  };
}

function materialScrapSnapshotMatches(snapshot: MaterialScrapTabSnapshot) {
  const current = snapshotMaterialScrapTab();
  return current.accountSetKey === snapshot.accountSetKey
    && materialScrapSnapshotAccessCurrent(snapshot)
    && current.exists === snapshot.exists
    && current.dirty === snapshot.dirty
    && current.lockedObjectId === snapshot.lockedObjectId
    && current.lockReadOnly === snapshot.lockReadOnly
    && current.lockMessage === snapshot.lockMessage
    && current.lockCanOverride === snapshot.lockCanOverride
    && current.dirtyRevision === snapshot.dirtyRevision;
}

function materialScrapSnapshotOwnerCurrent(snapshot: MaterialScrapTabSnapshot) {
  return !documentAppUnmounted
    && currentMaterialScrapAccountSetKey() === snapshot.accountSetKey
    && session.masterDataSessionKey.value === snapshot.sessionKey;
}

function materialScrapSnapshotAccessCurrent(snapshot: MaterialScrapTabSnapshot) {
  return materialScrapSnapshotOwnerCurrent(snapshot)
    && documentPermissionRevision === snapshot.accessRevision;
}

function currentMaterialScrapAccountSetKey() {
  return session.accountSetId.value || session.accountSetCode.value;
}

function replaceMaterialScrapTab(
  options: MaterialScrapTabReplacementOptions
): Promise<MaterialScrapTabReplacementResult> {
  const accessCurrent = captureDocumentAccess("materialScrap", options.nextBillNo ? "read" : "create");
  if (!accessCurrent()) return Promise.resolve({ ok: false, cancelled: false, message: "没有材料报废单的读取或录单权限。" });
  const blockedMessage = accountSetSwitching.value
    ? "账套正在切换，完成前不能打开或新建材料报废单。"
    : materialScrapPushInFlight.value && !options.allowDuringPush
      ? "材料报废下推正在等待最终结果，完成前不能替换材料报废页。"
      : materialScrapMutationInFlight.value
        ? "材料报废单正在执行保存、预览或生命周期操作，完成前不能替换页面。"
        : materialScrapOverrideInFlight.value
          ? "材料报废单正在取得编辑锁，完成前不能替换页面。"
          : "";
  if (blockedMessage) {
    formMessage.value = blockedMessage;
    return Promise.resolve({ ok: false, cancelled: false, message: blockedMessage });
  }
  const requestId = materialScrapOpenRequestSerial + 1;
  materialScrapOpenRequestSerial = requestId;
  materialScrapReplacementPendingCount += 1;
  materialScrapReplacementInFlight.value = true;
  const execute = async (): Promise<MaterialScrapTabReplacementResult> => {
    let confirmedSnapshotForRestore: MaterialScrapTabSnapshot | null = null;
    let releasedPreviousLockBillNo = "";
    if (!accessCurrent() || requestId !== materialScrapOpenRequestSerial) {
      return { ok: false, cancelled: true, message: "打开请求已被后续材料报废单请求替代。" };
    }
    if (materialScrapMutationInFlight.value) {
      return { ok: false, cancelled: false, message: "材料报废单正在执行保存或生命周期操作，完成前不能替换页面。" };
    }
    try {
      if (
        !options.dirtyAlreadyConfirmed
        && !confirmDirtyTabReplacement(materialScrapTabId, options.nextAction)
      ) {
        return { ok: false, cancelled: true, message: "" };
      }
      if (options.dirtyAlreadyConfirmed && !options.confirmedSnapshot) {
        return { ok: false, cancelled: false, message: "材料报废页缺少已确认状态快照，已阻止覆盖。" };
      }
      const confirmedSnapshot = options.confirmedSnapshot ?? snapshotMaterialScrapTab();
      confirmedSnapshotForRestore = confirmedSnapshot;
      if (!materialScrapSnapshotMatches(confirmedSnapshot)) {
        return { ok: false, cancelled: false, message: "确认后材料报废页内容已变化，已阻止覆盖。" };
      }

      let detail: DocumentDetail | null = null;
      if (options.prepare) {
        const prepared = await options.prepare();
        if (!accessCurrent()) return { ok: false, cancelled: true, message: "打开请求的身份或权限已变化。" };
        if (!prepared.ok || !prepared.data) {
          const message = prepared.message || "材料报废单详情加载失败。";
          formMessage.value = message;
          return { ok: false, cancelled: false, message };
        }
        detail = prepared.data;
      }
      if (!accessCurrent() || requestId !== materialScrapOpenRequestSerial) {
        return { ok: false, cancelled: true, message: "打开请求已被后续材料报废单请求替代。" };
      }
      if (!materialScrapSnapshotMatches(confirmedSnapshot)) {
        return { ok: false, cancelled: false, message: "加载期间材料报废页内容已变化，已阻止覆盖。" };
      }
      if (materialScrapMutationInFlight.value) {
        return { ok: false, cancelled: false, message: "材料报废单操作尚未完成，已阻止覆盖。" };
      }

      const existing = tabs.tabs.value.find((tab) => tab.id === materialScrapTabId);
      const previousLockBillNo = existing?.lockedObjectId;
      if (previousLockBillNo && previousLockBillNo !== options.nextBillNo) {
        const released = await releaseDocumentLock("materialScrap", previousLockBillNo);
        if (!released.ok) {
          if (!accessCurrent()) return { ok: false, cancelled: true, message: "打开请求的身份或权限已变化。" };
          const message = `材料报废单 ${previousLockBillNo} 的编辑锁释放失败，已阻止覆盖当前页面：${released.message || "锁服务未返回成功状态。"}`;
          formMessage.value = message;
          return { ok: false, cancelled: false, message };
        }
        releasedPreviousLockBillNo = previousLockBillNo;
      }

      if (
        !accessCurrent() || requestId !== materialScrapOpenRequestSerial
        || !materialScrapSnapshotMatches(confirmedSnapshot)
        || materialScrapMutationInFlight.value
      ) {
        await restoreReleasedMaterialScrapLock(releasedPreviousLockBillNo, confirmedSnapshot);
        return { ok: false, cancelled: false, message: "释放旧锁期间材料报废页状态已变化，已阻止覆盖。" };
      }

      const applied = await options.apply(detail, () => (
        accessCurrent() && requestId === materialScrapOpenRequestSerial
        && currentMaterialScrapAccountSetKey() === confirmedSnapshot.accountSetKey
      ));
      if (applied === false) {
        await restoreReleasedMaterialScrapLock(releasedPreviousLockBillNo, confirmedSnapshot);
        rollbackMaterialScrapTabMetadata(confirmedSnapshot);
        const message = formMessage.value || "材料报废页签打开失败。";
        return { ok: false, cancelled: false, message };
      }
      return { ok: true, cancelled: false, message: "" };
    } catch (error) {
      const tab = tabs.tabs.value.find((item) => item.id === materialScrapTabId);
      if (confirmedSnapshotForRestore && materialScrapSnapshotOwnerCurrent(confirmedSnapshotForRestore)
        && options.nextBillNo && tab?.lockedObjectId === options.nextBillNo) {
        await releaseDocumentLock("materialScrap", options.nextBillNo);
      }
      if (confirmedSnapshotForRestore) {
        await restoreReleasedMaterialScrapLock(releasedPreviousLockBillNo, confirmedSnapshotForRestore);
        rollbackMaterialScrapTabMetadata(confirmedSnapshotForRestore);
      }
      if (!accessCurrent()) return { ok: false, cancelled: true, message: "打开请求的身份或权限已变化。" };
      const message = error instanceof Error ? error.message : "材料报废页替换失败。";
      formMessage.value = message;
      return { ok: false, cancelled: false, message };
    }
  };
  const result = materialScrapReplacementQueue.then(execute, execute);
  const trackedResult = result.finally(() => {
    materialScrapReplacementPendingCount = Math.max(0, materialScrapReplacementPendingCount - 1);
    materialScrapReplacementInFlight.value = materialScrapReplacementPendingCount > 0;
  });
  materialScrapReplacementQueue = trackedResult.then(() => undefined, () => undefined);
  return trackedResult;
}

function rollbackMaterialScrapTabMetadata(snapshot: MaterialScrapTabSnapshot) {
  if (!materialScrapSnapshotAccessCurrent(snapshot)) return;
  const tab = tabs.tabs.value.find((item) => item.id === materialScrapTabId);
  if (!snapshot.exists) {
    if (tab) {
      materialScrapInternalRollbackClose = true;
      try {
        tabs.closeNow(materialScrapTabId);
      } finally {
        materialScrapInternalRollbackClose = false;
      }
    }
    return;
  }
  if (!tab || currentMaterialScrapAccountSetKey() !== snapshot.accountSetKey) return;
  tab.dirty = snapshot.dirty;
  tab.lockedObjectId = snapshot.lockedObjectId || undefined;
  if (!snapshot.lockedObjectId) {
    tab.lockReadOnly = snapshot.lockReadOnly;
    tab.lockMessage = snapshot.lockMessage;
    tab.lockCanOverride = snapshot.lockCanOverride;
  }
}

async function restoreReleasedMaterialScrapLock(
  previousLockBillNo: string,
  snapshot: MaterialScrapTabSnapshot
) {
  if (!previousLockBillNo || !materialScrapSnapshotAccessCurrent(snapshot)) return;
  const tab = tabs.tabs.value.find((item) => item.id === materialScrapTabId);
  if (!tab || snapshot.lockedObjectId !== previousLockBillNo) return;
  const restored = await applyMaterialScrapDocumentLock(previousLockBillNo, () => (
    materialScrapSnapshotAccessCurrent(snapshot)
    && tabs.tabs.value.some((item) => item.id === materialScrapTabId)
  ));
  if (!materialScrapSnapshotAccessCurrent(snapshot)) return;
  const restoredTab = tabs.tabs.value.find((item) => item.id === materialScrapTabId);
  if (restoredTab) {
    restoredTab.dirty = snapshot.dirty;
  }
  if (!restored) {
    tab.lockReadOnly = true;
    tab.lockCanOverride = false;
    tab.lockMessage = `材料报废单 ${previousLockBillNo} 的编辑锁恢复失败，已转只读。`;
  }
}

function openOutsourcingForm(row: Record<string, unknown> | undefined, refValue: InstanceType<typeof OutsourcingDocumentForm> | null) {
  const billNo = row?.billNo == null ? "" : String(row.billNo);
  if (billNo) {
    void refValue?.loadDocument(billNo);
    return;
  }
  refValue?.startNew();
}

function documentTypeByListTabId(tabId: string): OpenableDocumentType | "" {
  const listMap: Record<string, OpenableDocumentType> = {
    "sales-quote-form-list": "salesQuote",
    "sales-order-form-list": "salesOrder",
    "delivery-notice-form-list": "deliveryNotice",
    "sales-out-list": "salesOut",
    "sales-out-form-list": "salesOut",
    "sales-return-form-list": "salesReturn",
    "purchase-order-form-list": "purchaseOrder",
    "purchase-in-list": "purchaseIn",
    "purchase-in-form-list": "purchaseIn",
    "purchase-return-list": "purchaseReturn",
    "purchase-return-form-list": "purchaseReturn",
    "material-issue-form-list": "materialIssue",
    "material-return-form-list": "materialReturn",
    "material-scrap-form-list": "materialScrap",
    "product-in-form-list": "productIn",
    "other-in-form-list": "otherStockIn",
    "other-out-form-list": "otherStockOut",
    "stock-transfer-form-list": "stockTransfer",
    "stock-count-form-list": "stockCount",
    "stock-count-gain-form-list": "stockCountGain",
    "stock-count-loss-form-list": "stockCountLoss"
  };
  return listMap[tabId] ?? "";
}

function documentTypeByFormTabId(tabId: string): OpenableDocumentType | "" {
  const formMap: Record<string, OpenableDocumentType> = {
    [salesQuoteTabId]: "salesQuote",
    "sales-order-form": "salesOrder",
    [deliveryNoticeTabId]: "deliveryNotice",
    [outboundTabId]: "salesOut",
    [salesReturnTabId]: "salesReturn",
    [purchaseOrderTabId]: "purchaseOrder",
    [purchaseInTabId]: "purchaseIn",
    [purchaseReturnTabId]: "purchaseReturn",
    [materialIssueTabId]: "materialIssue",
    [materialReturnTabId]: "materialReturn",
    [materialScrapTabId]: "materialScrap",
    [productInTabId]: "productIn",
    [otherStockInTabId]: "otherStockIn",
    [otherStockOutTabId]: "otherStockOut",
    [stockTransferTabId]: "stockTransfer",
    [stockCountTabId]: "stockCount",
    [stockCountGainTabId]: "stockCountGain",
    [stockCountLossTabId]: "stockCountLoss"
  };
  return formMap[tabId] ?? "";
}
function canShowEntry(entry: ShellEntry) {
  return showInNavigation(entry.id) && canOpenEntry(entry);
}
const bomSeed = ref({ productCode: "", bomId: "" });
function openBomQuery(row: Record<string, unknown>) {
  const entry = typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries)).find(e => e.id === "bom-query");
  if (!entry || !canOpenEntry(entry) || accountSetSwitching.value) return;
  bomSeed.value = { productCode: String(row.productCode ?? ""), bomId: String(row.id ?? "") };
  void openEntry(entry);
}
watch(session.masterDataSessionKey, () => { bomSeed.value = { productCode: "", bomId: "" }; });
function openMaterialDictionary(id: MaterialDictionary) {
  if (!isMaterialDictionary(id) || accountSetSwitching.value || !canMaintainMasterList(id)) return;
  const entry = typedModuleCatalog.flatMap(module => module.groups.flatMap(group => group.entries))
    .find(candidate => candidate.id === id);
  if (entry) void openEntry(entry);
}
function canOpenEntry(entry: ShellEntry) {
  const canonical = typedModuleCatalog.flatMap((module) => module.groups.flatMap((group) => group.entries)).find((candidate) => candidate.id === deliveryCatalogEntryId(entry.id));
  if (!canonical || !isImplementedHomeEntry(entry) || !isDeliveryEntryAccessible(entry.id)) return false;
  if (canonical.id === "account-set-settings") return isAdminUser.value;
  return hasEntryPermission(canonical, permission => session.hasPermission(permission));
}
async function loadPrintTemplates() {
  if (printTemplateSaving.value || accountSetSwitching.value || !canManagePrintTemplates.value) return;
  const epoch = ++printLoadEpoch;
  const signal = newPrintRequest();
  const accountCode = session.accountSetCode.value;
  printTemplates.value = [];
  const account = session.accountSetId.value;
  const role = session.userRoleCode.value;
  const [result, roles, capabilities] = await Promise.all([
    fetchPrintTemplates(signal),
    canManagePrintTemplates.value ? fetchPrintTemplateRoles(signal) : [],
    getPrintCapabilities(signal)
  ]);
  if (signal.aborted || accountSetSwitching.value || !canManagePrintTemplates.value || accountCode !== session.accountSetCode.value
      || epoch !== printLoadEpoch || account !== session.accountSetId.value || role !== session.userRoleCode.value) return;
  printTypes.value = capabilities?.map(({ documentType, label }) => ({ documentType, documentTitle: label })) ?? printTemplateDocumentTypes;
  enabledPrintRoles.value = roles;
  printTemplates.value = result.data;
  if (!printTemplateEdited.value) selectPrintTemplate(printTemplateForm.documentType);
  printTemplateMessage.value = result.ok ? "" : result.message;
}
function selectPrintTemplate(documentType: string, templateCode?: string) {
  printSaveEpoch++;
  const template = printTemplates.value.find((item) => item.documentType === documentType && item.templateCode === templateCode)
    ?? printDocumentOptions.value.find((item) => item.documentType === documentType)
    ?? { ...defaultPrintTemplateForm, documentType, documentTitle: documentType };
  printTemplateEdited.value = false;
  applyPrintTemplateToForm(template);
  printTemplateMessage.value = "";
}
function applyPrintTemplateToForm(template: PrintTemplateConfig) {
  const layout = template.editLayout;
  Object.assign(printTemplateForm, { version: template.version, isBuiltin: template.isBuiltin, editLayout: layout,
    hasDraft: template.hasDraft, publishedRevisionNo: template.publishedRevisionNo, draftRevisionNo: template.draftRevisionNo });
  if (layout) template = { ...template, companyName: layout.header.companyName, headerNote: layout.header.headerNote,
    footerNote: layout.footer.footerNote, showSignature: layout.signatures.visible, showSeal: layout.signatures.showSeal,
    paperSize: layout.page.size, pageOrientation: layout.page.orientation, copyCount: layout.page.copies,
    marginTopMm: String(layout.page.marginMm[0]), marginRightMm: String(layout.page.marginMm[1]),
    marginBottomMm: String(layout.page.marginMm[2]), marginLeftMm: String(layout.page.marginMm[3]) };
  printTemplateForm.documentType = template.documentType;
  printTemplateForm.documentTitle = template.documentTitle;
  printTemplateForm.templateCode = template.templateCode;
  printTemplateForm.templateName = template.templateName;
  printTemplateForm.roleCode = template.roleCode || "";
  printTemplateForm.companyName = template.companyName;
  printTemplateForm.headerNote = template.headerNote;
  printTemplateForm.footerNote = template.footerNote;
  printTemplateForm.showSignature = template.showSignature;
  printTemplateForm.showSeal = template.showSeal;
  printTemplateForm.isDefault = template.isDefault;
  printTemplateForm.paperSize = template.paperSize || "A4";
  printTemplateForm.pageOrientation = template.pageOrientation || "PORTRAIT";
  printTemplateForm.marginTopMm = template.marginTopMm || "12";
  printTemplateForm.marginRightMm = template.marginRightMm || "12";
  printTemplateForm.marginBottomMm = template.marginBottomMm || "12";
  printTemplateForm.marginLeftMm = template.marginLeftMm || "12";
  printTemplateForm.copyCount = template.copyCount || 1;
  printTemplateForm.enabled = template.enabled;
}
let printSaveEpoch = 0;
watch(printTemplateForm, () => { printSaveEpoch++; }, { flush: "sync" });
onBeforeUnmount(() => {
  printRequest?.abort();
  printLoadEpoch++;
  printSaveEpoch++;
  printSaveRequest++;
});
function beginTemplateSave() {
  const signal = newPrintRequest();
  const load = ++printLoadEpoch;
  const request = ++printSaveRequest;
  const edit = printSaveEpoch;
  const account = session.accountSetId.value || session.accountSetCode.value;
  const role = session.userRoleCode.value;
  printTemplateSaving.value = true;
  return {
    signal,
    current: () => !signal.aborted && request === printSaveRequest && load === printLoadEpoch && canManagePrintTemplates.value
      && !accountSetSwitching.value && account === (session.accountSetId.value || session.accountSetCode.value)
      && role === session.userRoleCode.value,
    unchanged: () => edit === printSaveEpoch,
    finish: () => { if (request === printSaveRequest) printTemplateSaving.value = false; }
  };
}
function saveActivePrintTemplate() { return persistPrintTemplate("draft"); }
function copyActivePrintTemplate() { return persistPrintTemplate("clone"); }

async function persistPrintTemplate(action: "clone" | "draft" | "publish" | "default" | "restore" | "history") {
  if (printTemplateSaving.value || accountSetSwitching.value || !canManagePrintTemplates.value) return;
  if (!printTemplatesReady.value) return;
  const template = printTemplateForm;
  const validVersion = (v?: number) => Number.isInteger(v) && Number(v) > 0;
  if (!template.isBuiltin && !validVersion(template.version)) return;
  if (template.isBuiltin && action !== "clone" && action !== "restore") return;
  if ((action === "publish" && !template.hasDraft) || (action === "default" && !template.enabled)) return;
  if (printTemplateEdited.value && ["publish","default","restore"].includes(action)) return;
  if (action === "draft") {
    if (!template.editLayout) return;
    const margins = [template.marginTopMm,template.marginRightMm,template.marginBottomMm,template.marginLeftMm];
    if (margins.some(v => !String(v).trim() || !Number.isFinite(Number(v)) || Number(v)<0 || Number(v)>50)
        || !Number.isInteger(template.copyCount) || template.copyCount < 1 || template.copyCount > 5) {
      printTemplateMessage.value = "请填写有效边距和 1 至 5 的整数联次。";
      return;
    }
  }
  if (action === "clone" && printTemplateEdited.value && printTemplateForm.editLayout) {
    printTemplateMessage.value = "请先保存当前草稿，再基于该版本新建副本。";
    return;
  }
  const pending = beginTemplateSave();
  try {
    const form = { ...printTemplateForm };
    const { documentType: type, templateCode: code, roleCode } = form;
    if (action === "history") {
      const result = await printRevisions(type, code, undefined, pending.signal);
      if (!pending.current() || !pending.unchanged()) return;
      const last = result.data?.find(item => item.status === "PUBLISHED");
      printTemplateMessage.value = !result.ok ? result.message : last
        ? "最近发布 V" + last.revisionNo + " · " + last.publishedBy + " · " + new Date(last.publishedAt!).toLocaleString() + " " + last.changeSummary
        : "尚无发布修订";
      return;
    }
    const expectedVersion = form.version!;
    const restore = action === "restore";
    const current = printTemplates.value.find(row => !row.isBuiltin && row.enabled && row.isDefault
      && row.documentType === type && (row.roleCode || "") === (roleCode || ""));
    if (restore && current && !validVersion(current.version)) return;
    const result = action === "clone"
      ? await clonePrintTemplate(type, { sourceTemplateCode: code, templateCode: "COPY-" + Date.now(),
          templateName: (form.templateName || "标准模板").slice(0, 115) + " 副本", roleCode }, pending.signal)
      : action === "draft"
      ? await savePrintDraft(type, code, { expectedVersion, layout: editedLayout(form), roleCode, templateName: form.templateName }, pending.signal)
      : action === "publish"
      ? await publishPrintTemplate(type, code, { expectedVersion, setAsDefault: form.isDefault }, pending.signal)
      : await setPrintDefault(type, { roleCode, templateCode: restore ? "BUILTIN_STANDARD" : code,
          expectedVersion: restore ? current?.version : expectedVersion }, pending.signal);
    if (!pending.current()) return;
    if (!result.ok || !result.data) {
      if (!pending.unchanged()) return;
      const conflict = result.accountConflict ? "账套已切换" : "模板版本或状态冲突";
      const detail = result.message || "请刷新后重试。";
      printTemplateMessage.value = result.status === 409
        ? (detail.includes(conflict) ? detail : conflict + "。" + detail)
        : result.message || "打印模板操作失败。";
      return;
    }
    let saved = result.data;
    if (action === "publish" || action === "default" || restore) {
      const fresh = await fetchPrintTemplates(pending.signal);
      if (!pending.current()) return;
      printTemplates.value = fresh.ok ? fresh.data : [];
      if (!pending.unchanged()) return;
      if (!fresh.ok) {
        printTemplateMessage.value = "操作已完成，列表刷新失败，请重新打开。";
        return;
      }
      saved = fresh.data.find(row => row.documentType === type && row.templateCode === saved.templateCode) ?? saved;
    } else {
      upsertPrintTemplate(saved);
    }
    if (!pending.unchanged()) return;
    applyPrintTemplateToForm(saved);
    if (action === "draft") printTemplateForm.isDefault = form.isDefault;
    printTemplateEdited.value = false;
    printTemplateMessage.value = { clone: "已新建草稿副本", draft: "草稿已保存，发布后生效", publish: "模板已发布",
      default: "已设为当前范围默认", restore: (roleCode || "通用") + "范围已恢复系统内置默认" }[action];
  } finally {
    pending.finish();
  }
}
function editedLayout(form: PrintTemplateConfig) {
  const layout = form.editLayout!;
  return {
    ...layout,
    page: { ...layout.page, size: form.paperSize, orientation: form.pageOrientation, copies: Number(form.copyCount),
      marginMm: [form.marginTopMm, form.marginRightMm, form.marginBottomMm, form.marginLeftMm].map(Number) },
    header: { ...layout.header, companyName: form.companyName, headerNote: form.headerNote },
    footer: { ...layout.footer, footerNote: form.footerNote },
    signatures: { ...layout.signatures, visible: form.showSignature, showSeal: form.showSeal }
  } as PrintLayout;
}
function upsertPrintTemplate(saved: PrintTemplateConfig) {
  const others = printTemplates.value
    .filter((template) => !(template.documentType === saved.documentType && template.templateCode === saved.templateCode))
    .map((template) => saved.isDefault && template.documentType === saved.documentType && (template.roleCode || "") === (saved.roleCode || "") ? { ...template, isDefault: false } : template);
  printTemplates.value = [...others, saved];
}
function preferredPrintTemplate(templates: PrintTemplateConfig[]) {
  return templates.find((template) => template.effective)
    ?? templates.find((template) => template.isDefault && template.roleCode === session.userRoleCode.value)
    ?? templates.find((template) => template.isDefault && !template.roleCode)
    ?? templates.find((template) => template.roleCode === session.userRoleCode.value)
    ?? templates.find((template) => !template.roleCode);
}
function closeNavigation() {
  modulePanelOpen.value = false;
  suppressNavigationUntil.value = 0;
}
function noop() {}
async function openNewMaterialScrapDocument(options: {
  title?: string;
  module?: string;
  nextAction: string;
  dirtyAlreadyConfirmed?: boolean;
  confirmedSnapshot?: MaterialScrapTabSnapshot;
}) {
  const title = options.title || "材料报废单";
  const module = options.module || "生产管理";
  return replaceMaterialScrapTab({
    nextAction: options.nextAction,
    dirtyAlreadyConfirmed: options.dirtyAlreadyConfirmed,
    confirmedSnapshot: options.confirmedSnapshot,
    apply: async () => {
      const opened = tabs.openTab({
        id: materialScrapTabId,
        title,
        module,
        kind: "form",
        dirty: true
      });
      if (!opened) {
        formMessage.value = "页签数量已达上限，未新建材料报废单。";
        return false;
      }
      const tab = tabs.tabs.value.find((item) => item.id === materialScrapTabId);
      if (tab) {
        tab.dirty = true;
        tab.lockedObjectId = undefined;
        tab.lockReadOnly = false;
        tab.lockMessage = "";
        tab.lockCanOverride = false;
      }
      activeModuleName.value = module;
      const started = startNewMaterialScrapSharedRuntime(currentMaterialScrapAccountSetKey());
      if (!started) formMessage.value = "材料报废页状态已变化，未能新建空白草稿。";
      return started;
    }
  });
}

async function openMaterialScrapDocument(
  payload: { billNo: string; sourceLineNo?: number | null },
  options: DocumentOpenOptions = {}
): Promise<MaterialScrapTabReplacementResult> {
  const billNo = payload.billNo.trim();
  if (!billNo) {
    return { ok: false, cancelled: false, message: "材料报废单号不能为空。" };
  }
  return replaceMaterialScrapTab({
    nextAction: `继续会打开材料报废单 ${billNo}`,
    nextBillNo: billNo,
    dirtyAlreadyConfirmed: options.materialScrapDirtyAlreadyConfirmed,
    confirmedSnapshot: options.materialScrapConfirmedSnapshot,
    allowDuringPush: options.materialScrapAllowDuringPush,
    prepare: () => fetchDocumentDetail("materialScrap", billNo),
    apply: async (detail, isCurrent) => {
      if (!detail) {
        return false;
      }
      if (!isCurrent()) {
        return false;
      }
      const target = openableDocumentTarget("materialScrap");
      const opened = tabs.openTab({
        id: target.tabId,
        title: target.title,
        module: target.module,
        kind: "form",
        dirty: false,
        lockedObjectId: billNo
      });
      if (!opened) {
        formMessage.value = `页签数量已达上限，未打开材料报废单 ${billNo}。`;
        return false;
      }
      const lockApplied = await applyMaterialScrapDocumentLock(billNo, isCurrent);
      if (!lockApplied) {
        formMessage.value = `材料报废单 ${billNo} 的编辑锁获取期间页签已变化，当前请求已取消。`;
        return false;
      }
      activeModuleName.value = target.module;
      await nextTick();
      if (!isCurrent() || !tabs.tabs.value.some((tab) => tab.id === materialScrapTabId)) {
        await releaseDocumentLock("materialScrap", billNo);
        return false;
      }
      const loadedMessage = payload.sourceLineNo
        ? `已追踪打开${target.title} ${billNo}，定位到第 ${payload.sourceLineNo} 行`
        : `已打开${target.title} ${billNo}`;
      if (!applyMaterialScrapSharedDetail(currentMaterialScrapAccountSetKey(), detail, billNo, loadedMessage)) {
        formMessage.value = `材料报废单 ${billNo} 加载期间状态已变化，当前请求已取消。`;
        await releaseDocumentLock("materialScrap", billNo);
        return false;
      }
      highlightedSourceBillNo.value = billNo;
      highlightedSourceLineNo.value = payload.sourceLineNo ?? null;
      if (tabs.activeTab.value.id === materialScrapTabId) {
        scrollHighlightedSourceLineIntoView();
      }
      formMessage.value = loadedMessage;
      return true;
    }
  });
}

async function openDocumentFromList(payload: { type: OpenableDocumentType; row: Record<string, unknown> }) {
  if (payload.type==="productIn" && !session.hasPermission("production.document.read")) return;
  const current = captureDocumentAccess(payload.type, "read", payload.type);
  if (!current()) return;
  const billNo = String(payload.row.billNo ?? "");
  if (!billNo) {
    return;
  }
  if (payload.type === "materialScrap") {
    await openMaterialScrapDocument({ billNo });
    return;
  }
  if (payload.type === outboundDocumentType) {
    const result = await fetchDocumentDetail(payload.type, billNo);
    if (!current()) return;
    if (!result.ok || !result.data) {
      formMessage.value = result.message || "单据详情加载失败。";
      return;
    }
    tabs.openTab({
      id: outboundTabId,
      title: "销售" + "出库单",
      module: "销售管理",
      kind: "form",
      dirty: false,
      lockedObjectId: billNo
    });
    await applyDocumentLock(outboundTabId, payload.type, billNo, current);
    if (!current()) return;
    activeModuleName.value = "销售管理";
    await nextTick();
    if (!current()) return;
    outboundFormRef.value?.applyDetail(result.data, `已打开${"销售"}${"出库单"} ${billNo}`);
    clearActiveDirty();
    return;
  }
  const result = await fetchDocumentDetail(payload.type, billNo);
    if (!current()) return;
  if (!result.ok || !result.data) {
    window.alert(result.message || "单据详情加载失败。");
    return;
  }
  const target = openableDocumentTarget(payload.type);
  if (payload.type==="purchaseOrder" && !confirmDirtyTabReplacement(purchaseOrderTabId,"继续将打开采购订单 "+billNo)) return;
  if (!tabs.openTab({
    id: target.tabId,
    title: target.title,
    module: target.module,
    kind: "form",
    dirty: false,
    lockedObjectId: billNo
  })) return;
  await applyDocumentLock(target.tabId, payload.type, billNo, current, result.data);
    if (!current() || tabs.activeTabId.value!==target.tabId) return;
  activeModuleName.value = target.module;
  await nextTick();
    if (!current() || tabs.activeTabId.value!==target.tabId) return;
  if (target.ref.value?.applyDetail(result.data, `已打开${target.title} ${billNo}`) === false) return;
  formMessage.value = `已打开${target.title} ${billNo}`;
  if (payload.type !== "salesOrder") clearActiveDirty();
}
async function openDocumentFromModule(
  payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null; createdDraft?: boolean },
  options: DocumentOpenOptions = {}
) {
  if (payload.type==="productIn" && !session.hasPermission("production.document.read")) return;
  const current = captureDocumentAccess(payload.type, "read", payload.type);
  if (!current()) return;
  if (payload.type === "materialScrap") {
    return openMaterialScrapDocument(payload, options);
  }
  if (
    ((tabs.activeTab.value.id === outboundTabId || tabs.activeTab.value.id === deliveryNoticeTabId) && (payload.type === "salesOrder" || payload.type === "deliveryNotice"))
    || (tabs.activeTab.value.id === purchaseInTabId && payload.type === "purchaseOrder")
    || (tabs.activeTab.value.id === purchaseReturnTabId && payload.type === "purchaseIn")
  ) {
    const tracePage = `trace:${tabs.activeTab.value.id}:${payload.type}`;
    const result = await fetchDocumentDetail(payload.type, payload.billNo);
    if (!current()) return;
    if (!result.ok || !result.data) {
      window.alert(result.message || "源单详情加载失败。");
      return;
    }
    const opened = openSourceTraceWindow(tracePage, sourceTraceTitle(payload.type), result.data, payload.sourceLineNo ?? null, documentDeliveryPolicy(payload.type));
    if (!opened) {
      window.alert("无法打开源单，请允许此站点打开新窗口后重试。");
      return;
    }
    formMessage.value = payload.sourceLineNo ? `已在新页签打开源单 ${payload.billNo}，定位到第 ${payload.sourceLineNo} 行` : `已在新页签打开源单 ${payload.billNo}`;
    return;
  }
  if (payload.type === outboundDocumentType) {
    const result = await fetchDocumentDetail(payload.type, payload.billNo);
    if (!current()) return;
    if (!result.ok || !result.data) {
      window.alert(result.message || "单据详情加载失败。");
      return;
    }
    tabs.openTab({
      id: outboundTabId,
      title: "销售" + "出库单",
      module: "销售管理",
      kind: "form",
      dirty: false,
      lockedObjectId: payload.billNo
    });
    await applyDocumentLock(outboundTabId, payload.type, payload.billNo, current);
    if (!current()) return;
    activeModuleName.value = "销售管理";
    await nextTick();
    if (!current()) return;
    outboundFormRef.value?.applyDetail(result.data, payload.sourceLineNo ? `已追踪打开${"销售"}${"出库单"} ${payload.billNo}，定位到第 ${payload.sourceLineNo} 行` : `已打开${"销售"}${"出库单"} ${payload.billNo}`, payload.sourceLineNo ?? null);
    clearActiveDirty();
    return;
  }
  const result = await fetchDocumentDetail(payload.type, payload.billNo);
    if (!current()) return;
  if (!result.ok || !result.data) {
    window.alert(result.message || "单据详情加载失败。");
    return;
  }
  const target = openableDocumentTarget(payload.type);
  if (payload.createdDraft && !confirmDirtyTabReplacement(target.tabId, "打开新生成的草稿将替换当前编辑")) {
    window.alert("已生成草稿 " + payload.billNo + "，当前编辑已保留。");
    return false;
  }
  const opened = tabs.openTab({
    id: target.tabId,
    title: target.title,
    module: target.module,
    kind: "form",
    dirty: false,
    lockedObjectId: payload.billNo
  }, payload.createdDraft ? createdDraftTabOverflowMessage(target.title, payload.billNo) : undefined);
  if (!opened) {
    if (payload.createdDraft) {
      formMessage.value = createdDraftTabOverflowMessage(target.title, payload.billNo);
    }
    return false;
  }
  await applyDocumentLock(target.tabId, payload.type, payload.billNo, current, result.data);
    if (!current()) return;
  activeModuleName.value = target.module;
  await nextTick();
    if (!current()) return;
  if (target.ref.value?.applyDetail(result.data, payload.sourceLineNo ? `已追踪打开${target.title} ${payload.billNo}，定位到第 ${payload.sourceLineNo} 行` : `已打开${target.title} ${payload.billNo}`, payload.sourceLineNo ?? null) === false) return;
  highlightedSourceBillNo.value = payload.billNo;
  highlightedSourceLineNo.value = payload.sourceLineNo ?? null;
  scrollHighlightedSourceLineIntoView();
  formMessage.value = payload.sourceLineNo ? `已追踪打开${target.title} ${payload.billNo}，定位到第 ${payload.sourceLineNo} 行` : `已打开${target.title} ${payload.billNo}`;
  if (payload.type !== "salesOrder") clearActiveDirty();
}

function createdDraftTabOverflowMessage(title: string, billNo: string) {
  return `已生成${title}草稿 ${billNo}，但当前页签已满，未自动打开。请关闭非必要页签后，从${title}列表查询该单据。`;
}

function sourceTraceTitle(type: OpenableDocumentType) {
  if (type === "salesQuote") {
    return "销售报价单";
  }
  if (type === "purchaseOrder") {
    return "采购订单";
  }
  if (type === "purchaseIn") {
    return "采购入库单";
  }
  if (type === "deliveryNotice") {
    return "发货通知单";
  }
  return "销售订单";
}

function openableDocumentTarget(type: OpenableDocumentType): { tabId: string; title: string; module: string; ref: { value: { applyDetail: (detail: DocumentDetail, message?: string, sourceLineNo?: number | null) => boolean | void; startNew: () => void } | null } } {
  switch (type) {
    case "salesQuote":
      return { tabId: salesQuoteTabId, title: "销售报价单", module: "销售管理", ref: salesQuoteFormRef };
    case "deliveryNotice":
      return { tabId: deliveryNoticeTabId, title: "发货通知单", module: "销售管理", ref: deliveryNoticeFormRef };
    case "purchaseOrder":
      return { tabId: purchaseOrderTabId, title: "采购订单", module: "采购管理", ref: purchaseOrderFormRef };
    case "purchaseIn":
      return { tabId: purchaseInTabId, title: "采购入库单", module: "采购管理", ref: purchaseInFormRef };
    case "purchaseReturn":
      return { tabId: purchaseReturnTabId, title: "采购退货单", module: "采购管理", ref: purchaseReturnFormRef };
    case "salesReturn":
      return { tabId: salesReturnTabId, title: "销售退货单", module: "销售管理", ref: salesReturnFormRef };
    case "materialReturn":
      return { tabId: materialReturnTabId, title: "生产退料单", module: "生产管理", ref: materialReturnFormRef };
    case "materialIssue":
      return { tabId: materialIssueTabId, title: "生产领料单", module: "生产管理", ref: materialIssueFormRef };
    case "materialScrap":
      return { tabId: materialScrapTabId, title: "材料报废单", module: "生产管理", ref: materialScrapFormRef };
    case "productIn":
      return { tabId: productInTabId, title: "产品入库单", module: "生产管理", ref: productInFormRef };
    case "otherStockIn":
      return { tabId: otherStockInTabId, title: "其他入库单", module: "库存管理", ref: otherStockInFormRef };
    case "otherStockOut":
      return { tabId: otherStockOutTabId, title: "其他出库单", module: "库存管理", ref: otherStockOutFormRef };
    case "stockTransfer":
      return { tabId: stockTransferTabId, title: "调拨单", module: "库存管理", ref: stockTransferFormRef };
    case "stockCount":
      return { tabId: stockCountTabId, title: "盘点单", module: "库存管理", ref: stockCountFormRef };
    case "stockCountGain":
      return { tabId: stockCountGainTabId, title: "盘盈单", module: "库存管理", ref: stockCountGainFormRef };
    case "stockCountLoss":
      return { tabId: stockCountLossTabId, title: "盘亏单", module: "库存管理", ref: stockCountLossFormRef };
    case "salesOrder":
    default:
      return { tabId: "sales-order-form", title: "销售订单", module: "销售管理", ref: salesOrderFormRef };
  }
}

async function applyDocumentLock(tabId: string, type: OpenableDocumentType, billNo: string, isCurrent = captureDocumentAccess(type), detail?: DocumentDetail) {
  if (!isCurrent()) return false;
  if (type === "purchaseOrder" && detail?.lines.some(line => line.sourcePurchasePlanId ||
      line.sourcePurchasePlanLineId || line.sourcePurchasePlanNo || line.sourcePurchasePlanLineNo != null)) {
    const tab = tabs.tabs.value.find(item => item.id === tabId);
    if (!tab) return false;
    tab.lockReadOnly = true;
    tab.lockCanOverride = false;
    tab.lockMessage = "历史采购计划来源订单仅可查询";
    return true;
  }
  const writable = hasDocumentPermission(session.hasPermission, type, "lock");
  const ownerContext = JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value]);
  const acquireKey = JSON.stringify([ownerContext, type, billNo]);
  const acquireSerial = writable ? (documentAcquireSerials.get(acquireKey) || 0) + 1 : 0;
  if (writable) documentAcquireSerials.set(acquireKey, acquireSerial);
  const lock = await (writable ? acquireDocumentLock(type, billNo) : fetchDocumentLockStatus(type, billNo));
  const tab = tabs.tabs.value.find((item) => item.id === tabId);
  if (!tab || !isCurrent()) {
    // Compensate only our own obsolete acquire. A status read never creates a lock,
    // and a newer acquisition or a different login/tenant must not be released.
    if (writable && lock.ok && lock.data && !lock.data.readOnly
      && ownerContext === JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value])
      && documentAcquireSerials.get(acquireKey) === acquireSerial) {
      await releaseDocumentLock(type, billNo);
    }
    return false;
  }
  tab.lockedObjectId = billNo;
  // SalesOrderForm clears dirty only after accepting a detail. A prefetched revision may be stale.
  if (type !== "salesOrder") tab.dirty = false;
  if (!lock.ok || !lock.data) {
    tab.lockReadOnly = true;
    tab.lockMessage = lock.message || "单据锁状态异常，已转只读";
    tab.lockCanOverride = false;
    return true;
  }
  applyLockStateToTab(tabId, lock.data);
  return true;
}

async function applyMaterialScrapDocumentLock(billNo: string, isCurrent: () => boolean) {
  const accessCurrent = captureDocumentAccess("materialScrap");
  return applyDocumentLock(materialScrapTabId, "materialScrap", billNo, () => accessCurrent() && isCurrent());
}

function applyLockStateToTab(tabId: string, lock: DocumentLockState) {
  const tab = tabs.tabs.value.find((item) => item.id === tabId);
  if (tab) {
    tab.lockReadOnly = Boolean(lock.readOnly);
    tab.lockCanOverride = Boolean(lock.canOverride);
    tab.lockMessage = lock.readOnly && lock.holderName ? `已被 ${lock.holderName} 打开，只读` : "";
  }
}

async function overrideActiveDocumentLock() {
  const tab = tabs.activeTab.value;
  const type = documentTypeByFormTabId(tab.id);
  if (!type || !tab.lockedObjectId || !activeLockCanOverride.value) {
    return;
  }
  const current = captureDocumentAccess(type, "lock");
  const lockedObjectId = tab.lockedObjectId;
  const isMaterialScrap = type === "materialScrap";
  if (isMaterialScrap && (!tab.lockReadOnly || !tab.lockCanOverride)) {
    formMessage.value = "材料报废单锁状态已变化，当前不能强制解锁。";
    return;
  }
  if (isMaterialScrap && materialScrapConcurrentOperationInFlight.value) {
    formMessage.value = "材料报废单正在切换账套/单据、保存、下推或取得编辑锁，当前不能强制解锁。";
    return;
  }
  if (isMaterialScrap) materialScrapOverrideInFlight.value = true;
  try {
    const result = await overrideDocumentLock(type, lockedObjectId);
    if (!current() || tab.lockedObjectId !== lockedObjectId) return;
    if (!result.ok || !result.data) {
      tab.lockMessage = result.message || "强制解锁失败。";
      return;
    }
    applyLockStateToTab(tab.id, result.data);
    formMessage.value = "已踢走当前持锁人，你可以编辑。";
  } finally {
    if (isMaterialScrap) materialScrapOverrideInFlight.value = false;
  }
}
async function openDeliveryNoticeFromSalesOrder(row: Record<string, unknown>) {
  const sourceCurrent = captureDocumentAccess("salesOrder");
  const targetCurrent = captureDocumentAccess("deliveryNotice", "create", "deliveryNotice");
  const current = () => sourceCurrent() && targetCurrent();
  if (!current()) return;
  const sourceBillNo = String(row.billNo ?? "");
  if (!sourceBillNo) {
    return;
  }
  const result = await fetchSalesOrderDetail(sourceBillNo);
  if (!current()) return;
  if (!result.ok || !result.data) {
    formMessage.value = result.message || "销售订单详情加载失败。";
    return;
  }
  const today = new Date();
  const dateText = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0")
  ].join("-");
  if (sourceFx(result.data.order).fxStatus==="LEGACY_UNKNOWN") {
    formMessage.value="来源单汇率缺失，请先补齐汇率";
    return;
  }
  if (result.data.order.closeStatus === "CLOSED" || result.data.order.frozenStatus === "FROZEN") {
    formMessage.value = `销售订单 ${sourceBillNo} 已关闭或冻结，不能下推`;
    return;
  }
  const lines = result.data.lines
    .filter((line) => line.lineFrozenStatus !== "FROZEN")
    .map((line) => ({ ...toPendingPushLine({ ...line, remainingQty: line.availableNoticeQty ?? line.remainingQty }, "shippedQty"), sourceOrderNo: sourceBillNo }))
    .filter((line) => line.remainingQty > 0);
  if (lines.length === 0) {
    formMessage.value = `销售订单 ${sourceBillNo} 已无剩余可通知数量`;
    return;
  }
  tabs.openTab({
    id: deliveryNoticeTabId,
    title: "发货通知单",
    module: "销售管理",
    kind: "form",
    dirty: true
  });
  activeModuleName.value = "销售管理";
  await nextTick();
  if (!current()) return;
  deliveryNoticeFormRef.value?.applyPushDownDraft({
    billNo: "",
    sourceOrderNo: sourceBillNo,
    partyCode: result.data.order.customerCode || "",
    partyName: result.data.order.customer || "",
    billDate: dateText,
    ...sourceFx(result.data.order),
    department: result.data.order.department || "销售部",
    ownerName: session.userName.value || result.data.order.ownerName || "本地管理员",
    lines
  });
  formMessage.value = `已由销售订单 ${sourceBillNo} 按剩余数量生成发货通知单草稿`;
}

async function openOutboundFromDeliveryNotice(row: Record<string, unknown>) {
  const sourceCurrent = captureDocumentAccess("deliveryNotice");
  const targetCurrent = captureDocumentAccess("salesOut", "create", "salesOut");
  const current = () => sourceCurrent() && targetCurrent();
  if (!current()) return;
  const sourceBillNo = String(row.billNo ?? "");
  if (!sourceBillNo) {
    return;
  }
  const result = await fetchDocumentDetail("deliveryNotice", sourceBillNo);
  if (!current()) return;
  if (!result.ok || !result.data) {
    formMessage.value = result.message || "发货通知单详情加载失败。";
    return;
  }
  if (sourceFx(result.data.document).fxStatus==="LEGACY_UNKNOWN") {
    formMessage.value="来源单汇率缺失，请先补齐汇率";
    return;
  }
  if (result.data.document.status !== "AUDITED") {
    formMessage.value = `发货通知单 ${sourceBillNo} 未审核，不能下推销售出库`;
    return;
  }
  const today = new Date();
  const dateText = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0")
  ].join("-");
  const lines = result.data.lines
    .map((line) => ({
      productId: String(line.productId ?? ""),
      productCode: String(line.productCode ?? ""),
      productName: String(line.productName ?? ""),
      spec: String(line.spec ?? ""),
      warehouseCode: String(line.warehouseCode ?? "CK-001"),
      sourceOrderNo: String(line.sourceOrderNo ?? ""),
      sourceLineNo: Number(line.sourceLineNo ?? line.lineNo ?? 0),
      sourceDeliveryNoticeNo: sourceBillNo,
      sourceDeliveryLineNo: Number(line.lineNo ?? 0),
      sourceQty: Number(line.qty ?? 0),
      executedQty: Number(line.shippedQty ?? 0),
      remainingQty: Number(line.remainingQty ?? line.qty ?? 0),
      qty: String(line.remainingQty ?? line.qty ?? ""),
      ...tradeSnapshot(line), priceSource:"SOURCE",
      taxRate: line.taxRate ?? 13,
      lineRemark: String(line.lineRemark ?? ""),
      planDeliveryDate: String(line.planDeliveryDate ?? "")
    }))
    .filter((line) => line.remainingQty > 0);
  if (lines.length === 0) {
    formMessage.value = `发货通知单 ${sourceBillNo} 已无剩余可出数量`;
    return;
  }
  tabs.openTab({
    id: outboundTabId,
    title: "销售" + "出库单",
    module: "销售管理",
    kind: "form",
    dirty: true
  });
  activeModuleName.value = "销售管理";
  await nextTick();
  if (!current()) return;
  outboundFormRef.value?.applyPushDownDraft({
    billNo: "",
    sourceOrderNo: sourceBillNo,
    partyCode: result.data.document.customerCode || "",
    partyName: result.data.document.customer || "",
    billDate: dateText,
    ...sourceFx(result.data.document),
    department: result.data.document.department || "销售部",
    ownerName: session.userName.value || result.data.document.ownerName || "本地管理员",
    lines
  });
  formMessage.value = `已由发货通知单 ${sourceBillNo} 生成销售出库单草稿`;
}
async function openPurchaseInFromPurchaseOrder(row: Record<string, unknown>, notify?: (text:string)=>void) {
  function blocked(text:string) {
    if (notify) notify(text);
    else formMessage.value=text;
  }
  const sourceCurrent = captureDocumentAccess("purchaseOrder");
  const targetCurrent = captureDocumentAccess("purchaseIn", "create", "purchaseIn");
  const current = () => sourceCurrent() && targetCurrent();
  if (!current()) return;
  const sourceBillNo = String(row.billNo ?? "");
  if (!sourceBillNo) {
    return;
  }
  const result = await fetchDocumentDetail("purchaseOrder", sourceBillNo).catch(()=>null);
  if (!current()) return;
  if (!result?.ok || !result.data) {
    blocked("采购订单详情加载失败，请刷新重试");
    return;
  }
  if (result.data.document.status !== "AUDITED") return blocked("订单未审核或已作废，不能收货");
  const today = new Date();
  const dateText = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0")
  ].join("-");
  if (sourceFx(result.data.document).fxStatus==="LEGACY_UNKNOWN") {
    blocked("来源单汇率缺失，请先补齐汇率");
    return;
  }
  if (result.data.document.closeStatus === "CLOSED" || result.data.document.frozenStatus === "FROZEN") {
    blocked("采购订单已关闭或冻结，不能下推");
    return;
  }
  const sourceVersion = result.data.document.version;
  if (row.orderLineId && (row.orderId !== result.data.document.id || String(row.version) !== String(sourceVersion)
    || !result.data.lines.some(line => line.lineId === row.orderLineId))) {
    blocked("订单或订单行已变更，请刷新执行跟踪后重新选择");
    return;
  }
  const lines = result.data.lines
    .filter(line => !row.orderLineId || line.lineId === row.orderLineId)
    .filter((line) => line.lineCloseStatus !== "CLOSED" && line.lineFrozenStatus !== "FROZEN")
    .map((line) => ({ ...toPendingPushLine(line, "receivedQty"), sourceOrderNo: sourceBillNo, sourceVersion }))
    .filter((line) => line.remainingQty > 0);
  if (lines.length === 0) {
    blocked("订单行已关闭、冻结或无剩余可入数量");
    return;
  }
  if (!confirmDirtyTabReplacement(purchaseInTabId, "继续会替换当前入库草稿")) return;
  const opened=tabs.openTab({
    id: purchaseInTabId,
    title: "采购入库单",
    module: "采购管理",
    kind: "form",
    dirty: true
  });
  if (!opened) return blocked("无法打开采购入库单，请检查未保存内容或关闭部分页签（上限 20 个）");
  activeModuleName.value = "采购管理";
  await nextTick();
  if (!current()) return;
  if (tabs.activeTabId.value !== purchaseInTabId || !purchaseInFormRef.value)
    return blocked("入库页签未就绪，请重新选择订单行");
  purchaseInFormRef.value.applyPushDownDraft({
    billNo: "",
    sourceOrderNo: sourceBillNo,
    partyCode: result.data.document.supplierCode || "",
    billDate: dateText,
    ...sourceFx(result.data.document),
    department: result.data.document.department || "采购部",
    ownerName: session.userName.value || result.data.document.ownerName || "本地管理员",
    lines
  });
  formMessage.value = `已由采购订单 ${sourceBillNo} 按剩余数量生成采购入库单草稿`;
}
function remainingLineQty(line: { qty?: number | string; remainingQty?: number | string }) {
  const remaining = Number(line.remainingQty ?? line.qty ?? 0);
  return Number.isFinite(remaining) ? Math.max(0, remaining) : 0;
}
function normalizedQty(value: number | string | undefined) {
  const qty = Number(value ?? 0);
  return Number.isFinite(qty) ? qty : 0;
}
function normalizedOptionalInt(value: number | string | undefined) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}
function toPendingPushLine(line: { lineNo?: number | string; productId?: string; productCode?: string; productName?: string; spec?: string; warehouseCode?: string; qty?: number | string; unitPrice?: number | string; shippedQty?: number | string; receivedQty?: number | string; remainingQty?: number | string; availableNoticeQty?: number | string; customerMaterialCode?: string; customerOrderNo?: string; lineRemark?: string; planDeliveryDate?: string }, executedField: "shippedQty" | "receivedQty"): PendingPushLine {
  const sourceQty = normalizedQty(line.qty);
  const executedQty = normalizedQty(line[executedField]);
  const remainingQty = remainingLineQty(line);
  return {
    productId: String(line.productId ?? ""),
    productCode: String(line.productCode ?? ""),
    productName: String(line.productName ?? ""),
    spec: String(line.spec ?? ""),
    warehouseCode: String(line.warehouseCode ?? "CK-001"),
    sourceLineNo: normalizedOptionalInt(line.lineNo),
    sourceQty,
    executedQty,
    remainingQty,
    selected: false,
    qty: String(line.remainingQty ?? remainingQty),
    ...tradeSnapshot(line), priceSource:"SOURCE", taxRate:(line as {taxRate?:string|number}).taxRate ?? 13,
    customerMaterialCode: String(line.customerMaterialCode ?? ""),
    customerOrderNo: String(line.customerOrderNo ?? ""),
    lineRemark: String(line.lineRemark ?? ""),
    planDeliveryDate: String(line.planDeliveryDate ?? "")
  };
}
function masterTitle(listKey: string) {
  return masterDataDefinitions[listKey]?.title ?? "基础资料";
}
function masterModule(_listKey: string) {
  return "基础资料";
}
function canMaintainMasterList(listKey: string) {
  const definition = masterDataDefinitions[listKey];
  return Boolean(definition && session.hasPermission(definition.maintainPermission));
}
function canMaintainMasterRecord(record: MasterRecordState) {
  return session.hasPermission(record.maintainPermission);
}
function newMasterForm(listKey: string, row: Record<string, unknown> | null, options: { copy?: boolean } = {}) {
  const definition = masterDataDefinitions[listKey];
  const form: Record<string, string> = {};
  definition.fields.forEach((field) => {
    if (row) {
      let value = String(listKey === "product-master-list" && field.name === "defaultWorkshop"
        ? row.defaultWorkshopCode || row[field.name] || "" : row[field.name] ?? "");
      if (field.type === "checkbox") {
        value = value === "是" || value === "true" ? "true" : "false";
      }
      form[field.name] = value;
      return;
    }
    form[field.name] = field.defaultValue ?? fieldOptionValue(field.options?.[0]);
  });
  if (definition.type === "product") form.categoryId = String(row?.categoryId ?? "");
  form.status = normalizeMasterStatus(row?.status ?? form.status ?? "启用");
  form.auditStatus = normalizeMasterAuditStatus(row?.auditStatus ?? form.auditStatus ?? "草稿");
  if (options.copy) {
    form.systemNo = "";
    form.code = "";
    form.auditStatus = "草稿";
    if (definition.type === "product") {
      for (const fields of Object.values(productAttachmentFields)) {
        form[fields.name] = "";
        form[fields.data] = "";
      }
    }
  }
  return form;
}

function openMasterRecord(
  payload: { listKey: string; row: Record<string, unknown> | null },
  options: {
    mode: "create" | "view" | "edit" | "copy";
    tabId?: string;
  } = { mode: "create" }
) {
  const definition = masterDataDefinitions[payload.listKey];
  if (!definition) {
    return;
  }
  if (options.mode !== "view" && !canMaintainMasterList(payload.listKey)) {
    return;
  }
  const title = masterTitle(payload.listKey);
  const code = String(payload.row?.code ?? "");
  if ((options.mode === "view" || options.mode === "edit") && !code) {
    return;
  }
  const persisted = options.mode === "view" || options.mode === "edit";
  const tabId = options.tabId ?? (
    persisted
      ? masterRecordTabId(payload.listKey, code)
      : options.mode === "copy"
        ? `${payload.listKey}:copy:${Date.now()}`
        : `${payload.listKey}:create`
  );
  const existingRecord = masterRecords[tabId];
  const existingTab = tabs.tabs.value.some((tab) => tab.id === tabId);
  if (existingRecord && existingTab) {
    tabs.activeTabId.value = tabId;
    if (options.mode === "edit") {
      if ((existingRecord.sparsePatch && existingRecord.version === null) || !canEditMasterDataRecord(existingRecord.type, existingRecord.form.auditStatus)) {
        existingRecord.error = existingRecord.version === null ? "资料版本失效，请关闭此页并刷新列表后重新打开。" : "已审核资料不能直接编辑，请先执行反审核。";
        return;
      }
      existingRecord.editing = true;
      existingRecord.readOnly = false;
      updateMasterTabTitle(tabId, `编辑${existingRecord.title}`);
    }
    return;
  }
  if (existingRecord && !existingTab) {
    delete masterRecords[tabId];
  }
  const form = newMasterForm(payload.listKey, payload.row, { copy: options.mode === "copy" });
  const editing = options.mode === "edit" && canEditMasterDataRecord(definition.type, form.auditStatus);
  const readOnly = options.mode === "view" || (options.mode === "edit" && !editing);
  const requiresVersion = Boolean(definition.sparsePatch);
  const version = requiresVersion ? (persisted ? parseMasterVersion(payload.row?.version) : 0) : null;
  const nextRecord: MasterRecordState = {
    id: tabId,
    listKey: payload.listKey,
    type: definition.type,
    title,
    editing,
    readOnly,
    productId: persisted ? String(payload.row?.id ?? "") : "",
    originalCode: persisted ? code : "",
    version,
    sparsePatch: requiresVersion,
    statusUpdating: false,
    saving: false,
    attachmentBusy: false,
    attachmentDirtyGroups: [],
    copiedWithoutAttachments: options.mode === "copy" && definition.type === "product",
    maintainPermission: definition.maintainPermission,
    allowDelete: definition.allowDelete !== false,
    fields: definition.fields,
    form,
    originalForm: { ...form },
    error: persisted && requiresVersion && version === null ? "资料版本缺失，请返回列表刷新后重试。" : "",
  };
  const actionTitle = options.mode === "view" ? title : options.mode === "edit" ? `编辑${title}` : `新增${title}`;
  const opened = tabs.openTab({
    id: tabId,
    title: actionTitle,
    module: masterModule(payload.listKey),
    kind: "form",
    dirty: options.mode === "create" || options.mode === "copy"
  });
  if (!opened) {
    return;
  }
  masterRecords[tabId] = nextRecord;
}

function masterRecordTabId(listKey: string, code: string) {
  return `${listKey}:record:${code}`;
}

function updateMasterTabTitle(tabId: string, title: string) {
  const targetTab = tabs.tabs.value.find((tab) => tab.id === tabId);
  if (targetTab) {
    targetTab.title = title;
  }
}

function openCreateMasterData(payload: { listKey: string }) {
  openMasterRecord({ listKey: payload.listKey, row: null }, { mode: "create" });
}

function openViewMasterData(payload: { listKey: string; row: Record<string, unknown> }) {
  openMasterRecord(payload, { mode: "view" });
}

function openEditMasterData(payload: { listKey: string; row: Record<string, unknown> }) {
  openMasterRecord(payload, { mode: "edit" });
}

function openCopyMasterData(payload: { listKey: string; row: Record<string, unknown> }) {
  openMasterRecord(payload, { mode: "copy" });
}

function editActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (!record || record.statusUpdating || record.saving || record.attachmentBusy || !canMaintainMasterRecord(record)) {
    return;
  }
  if (record.sparsePatch && record.version === null) {
    record.error = "资料版本失效，请关闭此页并刷新列表后重新打开。";
    return;
  }
  if (!canEditMasterDataRecord(record.type, record.form.auditStatus)) {
    record.error = "已审核资料不能直接编辑，请先执行反审核。";
    return;
  }
  record.editing = true;
  record.readOnly = false;
  record.error = "";
  updateMasterTabTitle(record.id, `编辑${record.title}`);
}
function updateActiveMasterField(name: string, value: string, categoryId?: string) {
  const record = activeMasterRecord.value;
  if (!record || record.readOnly || record.statusUpdating || record.saving || !canMaintainMasterRecord(record)) {
    return;
  }
  if (!isMasterDataFieldEditable(record.type, record.form.auditStatus, name)) {
    record.error = "已审核物料只能维护参考价格、默认仓库和供应商、预警及附件。";
    return;
  }
  record.form[name] = value;
  if (record.type === "product" && name === "category") record.form.categoryId = categoryId ?? "";
  if (!record.editing && record.type === "productName" && name === "name") {
    record.form.code = value.trim();
  }
  clearInactiveMasterFields(record);
  record.error = "";
  markActiveDirty();
}

function setMasterAttachmentBusy(recordId: string, busy: boolean) {
  const record = masterRecords[recordId];
  if (record?.type === "product") record.attachmentBusy = busy;
}

function updateActiveMasterAttachment(payload: { recordId: string; version: number | null; group: ProductAttachmentGroup; name: string; data: string }) {
  const record = activeMasterRecord.value;
  if (!record || record.id !== payload.recordId || record.type !== "product" || record.readOnly || record.saving
    || record.statusUpdating || record.version !== payload.version || !canMaintainMasterRecord(record)) return;
  const fields = productAttachmentFields[payload.group];
  if (!fields || !isMasterDataFieldEditable(record.type, record.form.auditStatus, fields.name)
    || !isMasterDataFieldEditable(record.type, record.form.auditStatus, fields.data)) return;
  Object.assign(record.form, { [fields.name]: payload.name, [fields.data]: payload.data });
  if (!record.attachmentDirtyGroups.includes(payload.group)) record.attachmentDirtyGroups.push(payload.group);
  record.error = "";
  markActiveDirty();
}

function masterFieldConditionMatches(
  condition: MasterDataField["visibleWhen"] | MasterDataField["requiredWhen"],
  form: Record<string, string>
) {
  return !condition || condition.values.includes(String(form[condition.field] ?? ""));
}

function isMasterFieldVisible(field: MasterDataField, form: Record<string, string>) {
  return masterFieldConditionMatches(field.visibleWhen, form);
}

function isMasterFieldRequired(field: MasterDataField, form: Record<string, string>) {
  return Boolean(field.required || (field.requiredWhen && masterFieldConditionMatches(field.requiredWhen, form)));
}

function clearInactiveMasterFields(record: MasterRecordState) {
  if (record.originalCode && isMasterDataAudited(record.form.auditStatus)) return;
  record.fields.forEach((field) => {
    if (field.clearWhenHidden && !isMasterFieldVisible(field, record.form)) {
      record.form[field.name] = "";
    }
  });
}

function openNewActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (!record || record.saving || record.attachmentBusy || !canMaintainMasterRecord(record)) {
    return;
  }
  if (tabs.activeTab.value?.dirty && !window.confirm("当前资料有未保存改动，确认新建空白资料？")) {
    return;
  }
  openCreateMasterData({ listKey: record.listKey });
}
function cancelActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (!record) {
    return;
  }
  const tabId = record.id;
  clearActiveDirty();
  tabs.closeNow(tabId);
  tabs.activeTabId.value = record.listKey;
}
async function saveActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (!record || record.readOnly || record.statusUpdating || record.saving || !canMaintainMasterRecord(record)) {
    return;
  }
  if (record.attachmentBusy) {
    record.error = "附件正在读取或校验，请完成后再保存。";
    return;
  }
  // Follow a temporary tab ID change only while that same tab has focus.
  let focused = true;
  const stop = watch(tabs.activeTabId, id => { focused = id === record.id; }, { flush: "sync" });
  record.saving = true;
  try {
    await performMasterRecordSave(record, () => focused);
  } finally {
    stop();
    record.saving = false;
  }
}

function captureMasterTarget(record: MasterRecordState) {
  const { id, type, originalCode } = record;
  const tab = tabs.tabs.value.find(item => item.id === id);
  const account = homeSessionContext.value;
  const revision = documentPermissionRevision;
  const valid = () => tab && tab.id === id && tabs.tabs.value.includes(tab)
    && masterRecords[id] === record && record.id === id && record.type === type
    && record.originalCode === originalCode && homeSessionContext.value === account
    && documentPermissionRevision === revision && !accountSetSwitching.value && canMaintainMasterRecord(record);
  return { tab, type, code: originalCode, valid };
}

async function performMasterRecordSave(record: MasterRecordState, focused: () => boolean) {
  const target = captureMasterTarget(record);
  if (!target.tab || !target.valid()) return;
  const expectedNameCode = target.code || record.form.code?.trim();
  if (!canEditMasterDataRecord(record.type, record.form.auditStatus)) {
    record.error = "已审核资料不能直接编辑，请先执行反审核。";
    return;
  }
  clearInactiveMasterFields(record);
  const missingField = record.fields.find((field) => isMasterFieldVisible(field, record.form)
    && isMasterDataFieldEditable(record.type, record.form.auditStatus, field.name)
    && isMasterFieldRequired(field, record.form)
    && !record.form[field.name]?.trim());
  if (missingField) {
    record.error = `${missingField.label}不能为空。`;
    return;
  }
  let result: Awaited<ReturnType<typeof createMasterData>>;
  if (record.editing) {
    if (record.sparsePatch) {
      if (record.version === null) {
        record.error = "资料版本缺失，请返回列表刷新后重试。";
        return;
      }
      const patch = buildMasterDataPatch(record);
      if (patch.error) {
        record.error = patch.error;
        return;
      }
      if (Object.keys(patch.changes).length === 0) {
        record.error = "没有需要保存的修改。";
        target.tab.dirty = false;
        return;
      }
      result = await patchMasterData(record.type, record.originalCode, {
        version: record.version,
        changes: patch.changes
      });
    } else {
      result = await updateMasterData(record.type, record.originalCode, { ...record.form });
    }
  } else {
    const payload = buildMasterDataCreatePayload(record);
    if (record.type === "product") {
      for (const field of record.fields.filter((candidate) => isProductReferencePriceField(candidate.name))) {
        const serialized = serializeMasterDataPatchValue(field, payload[field.name] ?? "", record.type);
        if (serialized.error) {
          record.error = serialized.error;
          return;
        }
        payload[field.name] = String(serialized.value ?? "");
      }
    }
    result = await createMasterData(record.type, payload);
  }
  if (!result.ok) {
    record.error = result.message;
    return;
  }
  if (!target.valid()) return;
  const savedRow = result.data?.rows[0] ?? {};
  const savedCode = String(savedRow.code ?? record.form.code ?? record.originalCode).trim();
  if (!savedCode || (target.type === "productName" && String(savedRow.code ?? "").trim() !== expectedNameCode)) {
    record.error = "保存响应缺少匹配的资料编码，请刷新列表确认。";
    return;
  }
  const nextTabId = masterRecordTabId(record.listKey, savedCode);
  // The list can open the persisted record before the create response reaches this tab.
  if (target.tab.id !== nextTabId && (tabs.tabs.value.some(tab => tab !== target.tab && tab.id === nextTabId)
    || masterRecords[nextTabId])) {
    record.error = `资料“${savedCode}”已保存，但正式记录已打开。请勿重复保存，请核对已打开的正式记录并关闭此新增页。`;
    tabs.overflowMessage.value = record.error;
    return;
  }
  mergeMasterDataResponse(record, savedRow);
  record.attachmentDirtyGroups = [];
  record.productId = String(savedRow.id ?? record.productId);
  record.originalCode = savedCode;
  record.editing = true;
  record.readOnly = false;
  record.originalForm = { ...record.form };
  record.error = "";
  if (record.id !== nextTabId) {
    target.tab.id = nextTabId;
    target.tab.title = `编辑${record.title}`;
    delete masterRecords[record.id];
    record.id = nextTabId;
    masterRecords[nextTabId] = record;
    if (focused()) tabs.activeTabId.value = nextTabId;
  } else {
    updateMasterTabTitle(record.id, `编辑${record.title}`);
  }
  target.tab.dirty = false;
}

function buildMasterDataCreatePayload(record: MasterRecordState) {
  const writableFields = new Set<string>();
  if (record.type === "product" && record.form.categoryId) writableFields.add("categoryId");
  record.fields.forEach((field) => {
    if (!field.readonly) {
      writableFields.add(field.name);
    }
    if (field.fileDataName) {
      writableFields.add(field.fileDataName);
    }
  });
  return Object.fromEntries(
    Object.entries(record.form).filter(([field]) => writableFields.has(field))
  );
}

async function auditActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (record) await auditMasterRecord(record);
}

async function auditMasterRecord(record: MasterRecordState) {
  const target = captureMasterTarget(record);
  if (!target.tab || !target.valid()) return;
  if (!record.editing || record.readOnly || record.statusUpdating || record.saving || record.attachmentBusy || (record.sparsePatch && record.version === null) || !record.originalCode || !canMaintainMasterRecord(record)) {
    return;
  }
  if (isMasterRecordDirty(record)) {
    record.error = "存在未保存修改，请先保存或放弃修改后再审核。";
    return;
  }
  record.statusUpdating = true;
  let result;
  try {
    result = await auditMasterData(target.type, target.code, record.version);
  } finally {
    record.statusUpdating = false;
  }
  if (!target.valid()) return;
  if (!result.ok) {
    record.error = result.message || "审核失败。";
    return;
  }
  mergeMasterLifecycleResponse(record, result.data?.rows[0], { auditStatus: "已审核" });
  record.originalForm = { ...record.form };
  record.error = "";
  target.tab.dirty = false;
}

async function reverseAuditActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (!record || record.statusUpdating || record.saving || record.attachmentBusy || (record.sparsePatch && record.version === null) || !record.originalCode || !canMaintainMasterRecord(record)) {
    return;
  }
  if (isMasterRecordDirty(record)) {
    record.error = "存在未保存修改，请先保存或放弃修改后再反审核。";
    return;
  }
  const target = captureMasterTarget(record);
  if (!target.tab || !target.valid()) return;
  record.statusUpdating = true;
  let result;
  try {
    result = await reverseAuditMasterData(target.type, target.code, record.version);
  } finally {
    record.statusUpdating = false;
  }
  if (!target.valid()) return;
  if (!result.ok) {
    record.error = result.message || "反审核失败。";
    return;
  }
  mergeMasterLifecycleResponse(record, result.data?.rows[0], { auditStatus: "草稿" });
  record.editing = true;
  record.readOnly = false;
  record.originalForm = { ...record.form };
  record.error = "";
  updateMasterTabTitle(record.id, `编辑${record.title}`);
  target.tab.dirty = false;
}
async function toggleActiveMasterStatus() {
  const record = activeMasterRecord.value;
  if (!record || record.statusUpdating || record.saving || record.attachmentBusy || (record.sparsePatch && record.version === null) || !record.originalCode || !canMaintainMasterRecord(record)) {
    return;
  }
  if (isMasterRecordDirty(record)) {
    record.error = "存在未保存修改，请先保存或放弃修改后再启用或禁用。";
    return;
  }
  const baselineVersion = record.version;
  const nextEnabled = (record.form.status || "启用") === "禁用";
  record.statusUpdating = true;
  try {
    const result = await setMasterDataStatus(record.type, record.originalCode, nextEnabled, baselineVersion);
    if (!result.ok) {
      record.error = result.message || "状态更新失败。";
      return;
    }
    const responseRow = result.data?.rows[0];
    const responseVersion = parseMasterVersion(responseRow?.version);
    const baselineChanged = record.sparsePatch
      && (baselineVersion === null || responseVersion !== baselineVersion + 1 || record.version !== baselineVersion);
    mergeMasterLifecycleResponse(record, responseRow, { status: nextEnabled ? "启用" : "禁用" });
    record.originalForm = { ...record.form };
    if (baselineChanged) {
      // A status response is not a complete field snapshot. Never give stale fields a newer edit version.
      record.version = null;
      record.readOnly = true;
      record.error = "启停状态已更新，但资料已被其他操作修改。请关闭此页并刷新列表后重新打开。";
    } else {
      record.error = "";
    }
  } finally {
    record.statusUpdating = false;
  }
}
async function deleteActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (!record?.editing || record.readOnly || record.statusUpdating || record.saving || record.attachmentBusy || (record.sparsePatch && record.version === null) || !record.originalCode || !record.allowDelete || !canMaintainMasterRecord(record)) {
    return;
  }
  if (isMasterRecordDirty(record)) {
    record.error = "存在未保存修改，请先保存或放弃修改后再删除。";
    return;
  }
  if (!window.confirm(`确定删除当前${record.title}吗？`)) {
    return;
  }
  const target = captureMasterTarget(record);
  if (!target.tab || !target.valid()) return;
  record.statusUpdating = true;
  let result;
  try {
    result = await deleteMasterData(target.type, target.code, record.version);
  } finally {
    record.statusUpdating = false;
  }
  if (!target.valid()) return;
  if (!result.ok) {
    record.error = result.message || "删除资料失败。";
    return;
  }
  const focused = tabs.activeTabId.value === record.id;
  target.tab.dirty = false;
  delete masterRecords[record.id];
  tabs.closeNow(record.id);
  if (focused) tabs.activeTabId.value = record.listKey;
}

function buildMasterDataPatch(record: MasterRecordState) {
  const changes: Record<string, MasterDataPatchValue> = {};
  for (const field of record.fields) {
    if (!isMasterDataPatchField(field)) {
      continue;
    }
    const attachmentGroup = record.type === "product" ? productAttachmentGroup(field.name) : null;
    if (attachmentGroup) {
      const pair = productAttachmentFields[attachmentGroup];
      const name = String(record.form[pair.name] ?? "");
      const data = String(record.form[pair.data] ?? "");
      if (record.attachmentDirtyGroups.includes(attachmentGroup)
        || name !== String(record.originalForm[pair.name] ?? "") || data !== String(record.originalForm[pair.data] ?? "")) {
        if (!isMasterDataFieldEditable(record.type, record.form.auditStatus, pair.name)
          || !isMasterDataFieldEditable(record.type, record.form.auditStatus, pair.data)) {
          return { changes: {}, error: `${field.label}当前不能修改。` };
        }
        changes[pair.name] = name || null;
        changes[pair.data] = data || null;
      }
      continue;
    }
    const currentValue = String(record.form[field.name] ?? "");
    const originalValue = String(record.originalForm[field.name] ?? "");
    if (currentValue !== originalValue) {
      if (!isMasterDataFieldEditable(record.type, record.form.auditStatus, field.name)) {
        return { changes: {}, error: `${field.label}在已审核后不能直接修改。` };
      }
      const serialized = serializeMasterDataPatchValue(field, currentValue, record.type);
      if (serialized.error) {
        return { changes: {}, error: serialized.error };
      }
      changes[field.name] = serialized.value;
    }
    const fileDataName = field.fileDataName;
    if (fileDataName) {
      const currentFileData = String(record.form[fileDataName] ?? "");
      const originalFileData = String(record.originalForm[fileDataName] ?? "");
      if (currentFileData !== originalFileData) {
        if (!isMasterDataFieldEditable(record.type, record.form.auditStatus, fileDataName)) {
          return { changes: {}, error: `${field.label}在已审核后不能直接修改。` };
        }
        changes[fileDataName] = currentFileData || null;
      }
    }
  }
  if (record.type === "product" && record.form.categoryId
    && ("category" in changes || record.form.categoryId !== record.originalForm.categoryId)) {
    changes.categoryId = record.form.categoryId;
    changes.category = record.form.category;
  }
  return { changes, error: "" };
}

function isMasterDataPatchField(field: MasterDataField) {
  return !field.readonly
    && !field.readonlyWhenEditing
    && !["code", "systemNo", "version", "auditStatus", "status", "enabled"].includes(field.name);
}

function serializeMasterDataPatchValue(field: MasterDataField, rawValue: string, masterType?: string): { value: MasterDataPatchValue; error: string } {
  const value = rawValue.trim();
  if (!value && !field.required) {
    return { value: null, error: "" };
  }
  if (field.type === "checkbox") {
    if (value !== "true" && value !== "false") {
      return { value: false, error: `${field.label}格式不正确。` };
    }
    return { value: value === "true", error: "" };
  }
  if (masterType === "product" && isProductReferencePriceField(field.name)) {
    try {
      return { value: normalizeProductReferencePrice(rawValue), error: "" };
    } catch (error) {
      return { value: null, error: `${field.label}${error instanceof Error ? error.message : "格式不正确。"}` };
    }
  }
  if (field.type === "number") {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return { value: null, error: `${field.label}必须是有效数字。` };
    }
    return { value: number, error: "" };
  }
  return { value: rawValue, error: "" };
}

function mergeMasterDataResponse(record: MasterRecordState, row: Record<string, unknown>) {
  const editableFormKeys = new Set([...record.fields.map((field) => field.name), "status", "auditStatus"]);
  editableFormKeys.forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(row, key)) {
      return;
    }
    const field = record.fields.find((candidate) => candidate.name === key);
    const value = record.listKey === "product-master-list" && key === "defaultWorkshop"
      ? row.defaultWorkshopCode || row[key] || "" : row[key];
    record.form[key] = field?.type === "checkbox"
      ? normalizeMasterCheckboxValue(value)
      : String(value ?? "");
  });
  record.form.status = normalizeMasterStatus(record.form.status || "启用");
  record.form.auditStatus = normalizeMasterAuditStatus(record.form.auditStatus || "草稿");
  if (record.sparsePatch) {
    const responseVersion = parseMasterVersion(row.version);
    if (responseVersion !== null) {
      record.version = responseVersion;
    } else if (record.editing && record.version !== null) {
      record.version += 1;
    } else {
      record.version = 0;
    }
  }
}

function mergeMasterLifecycleResponse(
  record: MasterRecordState,
  row: Record<string, unknown> | undefined,
  fallback: { auditStatus?: string; status?: string }
) {
  if (row?.auditStatus !== undefined || fallback.auditStatus !== undefined) {
    record.form.auditStatus = normalizeMasterAuditStatus(row?.auditStatus ?? fallback.auditStatus);
  }
  if (row?.status !== undefined || fallback.status !== undefined) {
    record.form.status = normalizeMasterStatus(row?.status ?? fallback.status);
  }
  if (record.sparsePatch) {
    const responseVersion = parseMasterVersion(row?.version);
    if (responseVersion !== null) {
      record.version = responseVersion;
    } else if (record.version !== null) {
      record.version += 1;
    }
  }
}

function isMasterRecordDirty(record: MasterRecordState) {
  return Boolean(tabs.tabs.value.find((tab) => tab.id === record.id)?.dirty);
}

function parseMasterVersion(value: unknown) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const version = Number(value);
  return Number.isInteger(version) && version >= 0 ? version : null;
}

function normalizeMasterAuditStatus(value: unknown) {
  const status = String(value ?? "").trim();
  return status === "AUDITED" || status === "已审核" ? "已审核" : "草稿";
}

function normalizeMasterStatus(value: unknown) {
  if (value === false || String(value ?? "").trim() === "禁用") {
    return "禁用";
  }
  return "启用";
}

function normalizeMasterCheckboxValue(value: unknown) {
  return value === true || value === 1 || value === "1" || value === "true" || value === "是" ? "true" : "false";
}
function markActiveDirty() {
  const activeTab = tabs.tabs.value.find((tab) => tab.id === tabs.activeTabId.value);
  if (activeTab && activeTab.kind === "form") {
    activeTab.dirty = true;
  }
}
function clearActiveDirty() {
  const activeTab = tabs.tabs.value.find((tab) => tab.id === tabs.activeTabId.value);
  if (activeTab) {
    activeTab.dirty = false;
  }
}
function markMasterDataImportDirty(dirty: boolean) {
  const importTab = tabs.tabs.value.find((tab) => tab.id === masterDataImportTabId);
  if (importTab) {
    importTab.dirty = dirty;
  }
}
function markNumberingRuleSettingsDirty(dirty: boolean) {
  const numberingTab = tabs.tabs.value.find((tab) => tab.id === numberingRuleSettingsTabId);
  if (numberingTab) {
    numberingTab.dirty = dirty;
  }
}
</script>

<style scoped>
.content-area--with-boundary { display: flex; flex-direction: column; }
.content-area--with-boundary > :deep(.capability-boundary) { flex: 0 0 auto; }
.content-area--with-boundary > :deep(.business-page),
.content-area--with-boundary > :deep(.data-list-page),
.content-area--with-boundary > :deep(.panel-page) { flex: 1 1 auto; height: auto; min-height: 0; }
.delivery-entry-label { font-size: 11px; font-weight: 400; }
</style>
