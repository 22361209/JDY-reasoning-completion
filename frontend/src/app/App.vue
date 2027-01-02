<template>
  <AppFeedbackHost v-if="active" />
  <AppConfirmHost v-if="active" />
  <div
    v-if="active"
    class="erp-shell"
    :style="{ '--collab-width': railWidth + 'px' }"
    :class="{ compact: preferences.compactDensity.value, 'nav-collapsed': navCollapsed }"
    @pointerdown.capture="dismissOutsideMenus"
    @focusin.capture="dismissOutsideMenus"
    @keydown.esc="closeShellMenus"
  >
    <div class="navigation-zone" :inert="drawerOverlay" @mouseleave="closeNavigation">
      <aside class="primary-nav" aria-label="主模块导航">
        <div class="brand-toggle">
          <ShellBrand @mouseenter="closeNavigation" @focus="closeNavigation" @click="selectWorkTab('home')" />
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
        </div>
        <nav id="primary-modules" aria-label="业务模块">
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
              @click="selectWorkTab(tab.id)"
            >
              <ShellIcon name="单据" :size="15" /><span>{{ tab.title }}</span>
            </button>
          </template>
        </nav>
        <details ref="userMenu" class="user-menu" @mouseenter="closeNavigation">
          <summary class="user-chip" data-testid="session-account-menu" :aria-label="`账号菜单，${session.userName.value}，${session.userRole.value}${accountBadge ? '，' + accountBadge : ''}`">
            <b class="user-avatar" :title="accountBadge || undefined">{{ session.userName.value.slice(0, 1) }}</b>
            <small v-if="navCollapsed && accountBadge" class="user-account user-account-short" :title="accountBadge">{{ shortAccount }}</small>
            <span>
              <strong data-testid="session-user-name">{{ session.userName.value }}</strong>
              <small v-if="accountBadge" class="user-account" :title="accountBadge">{{ accountBadge }}</small>
              <small data-testid="session-user-role">{{ session.userRole.value }}</small>
            </span>
            <ShellIcon name="展开" :size="15" />
          </summary>
          <div class="global-menu account-menu">
            <div v-if="isAdminUser || accountSets.length > 1" class="account-menu__section">
              <strong v-if="accountBadge" class="user-account">当前账套 · {{ accountBadge }}</strong>
              <select v-if="accountBadge" v-model="selectedAccountSetCode" :disabled="accountSetSwitching" data-testid="account-menu-account-set" aria-label="选择账套">
                <option v-for="accountSet in accountSets" :key="accountSet.code" :value="accountSet.code">{{ accountSet.name }}</option>
              </select>
              <button v-if="accountBadge" type="button" :disabled="accountSetSwitching || selectedAccountSetCode === session.accountSetCode.value"
                data-testid="account-menu-switch-account-set" @click="switchAccountSetFromMenu">切换账套</button>
              <button v-if="isAdminUser" type="button" data-testid="account-menu-open-account-set" @click="openAccountSetSettings">账套管理</button>
              <small v-if="accountSetSwitchMessage" role="status" data-testid="account-set-switch-message">{{ accountSetSwitchMessage }}</small>
            </div>
            <button type="button" data-testid="session-password-change" @click="closeShellMenus(); passwordChangeDialogRef?.openPasswordDialog()"><ShellIcon name="密码" :size="16" />修改密码</button>
            <button type="button" :disabled="accountSetSwitching" @click="switchWorkspace()">手机工作台</button>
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
        <p v-if="layoutError" role="alert">{{ layoutError }} <button type="button" @click="layout()">重试</button></p>
        <div v-if="activeModule.excluded" class="module-shell">
          <strong>{{ activeModuleName }}</strong>
          <span>该模块不进入首版深层业务，只保留可见壳层。</span>
        </div>
        <div v-else-if="activeEntryGroups.length || showApiTokens" class="entry-groups">
          <section v-if="showApiTokens" class="entry-group">
            <div class="entry-group__title">外部接入</div>
            <div class="entry-list"><div class="entry-row">
              <button class="entry-name" type="button" data-testid="entry-api-tokens"
                @click="openEntry(apiTokensEntry)">{{ apiTokensEntry.label }}</button>
            </div></div>
          </section>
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
                <PinButton v-if="entry.id !== 'sales-shipment-photos' || session.hasPermission(PERMISSIONS.SALES_SHIPMENT_PHOTO_VIEW)" :label="entry.label" :pinned="workbenchPrefs?.pinnedEntries.includes(entry.id) ?? false"
                  :disabled="saving || !workbenchPrefs" @toggle="toggle(entry.id)" />
              </div>
            </div>
          </section>
        </div>
        <p v-if="!activeModule.excluded && !showApiTokens && !activeEntryGroups.length" class="module-empty">该模块暂无可用功能</p>
      </section>
    </div>
    <main class="workbench" :inert="drawerOverlay">
      <header class="global-bar">
        <nav class="work-tabs" aria-label="内部页签" data-testid="work-tabs">
          <div class="work-tab home-tab" :class="{ active: tabs.activeTabId.value === 'home' }">
            <button class="tab-open" type="button" data-testid="tab-home" title="首页工作台"
              :aria-current="tabs.activeTabId.value === 'home' ? 'page' : undefined" @click="selectWorkTab('home')">
              <ShellIcon name="工作台" :size="14" /><span>首页工作台</span>
            </button>
          </div>
          <button v-if="tabsOverflow" type="button" class="tab-page" aria-label="向左滚动页签" @click="scrollTabs(-1)">‹</button>
          <div ref="workTabs" class="business-tabs" @scroll="clipTabClose">
            <div
              v-for="tab in tabs.tabs.value.filter(item => item.kind !== 'home')"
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
                @click="selectWorkTab(tab.id)"
              >
                <span>{{ tab.title }}</span>
                <b v-if="tab.dirty" aria-label="未保存">*</b>
              </button>
              <button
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
          </div>
          <button v-if="tabsOverflow" type="button" class="tab-page" aria-label="向右滚动页签" @click="scrollTabs(1)">›</button>
        </nav>
        <HomeFeatureSearch v-if="tabs.activeTab.value.kind !== 'home'" :switching="accountSetSwitching" v-model="keyword" :groups="homeSearchGroups" @open="openHomeSearchEntry" @direct="openDirect" />
        <ReleaseNotesEntry @click="openHelpTab({ id: 'changelog', title: '更新日志', module: '帮助', kind: 'shell', dirty: false })" />
        <QuickHelp @rules="openHelpTab({ id: 'rules', title: '功能 / 规则说明', module: '帮助', kind: 'shell', dirty: false })" />
        <div id="shell-topbar-collab-slot" data-slot="shell-topbar-collab-slot"></div>
      </header>
      <section class="content-area" :class="{ 'content-area--with-boundary': activeDocumentReadAllowed && Boolean(entryNotice(activeEntryId)) }" data-testid="content-area">
        <AppNoPermission v-if="detachedPageDenied" :code="activeReadCode" />
        <CapabilityBoundaryNotice v-if="partnerEntries.some(e => e.id === activeEntryId && canOpenEntry(e))"
          :entry-id="activeEntryId" />
        <template v-for="entry in partnerEntries" :key="entry.id">
          <component v-if="partnerTab(entry.id) && canOpenEntry(entry)"
            :is="entry.id === 'customer-material-price' ? CustomerMaterialPricePage : SupplierMaterialPricePage"
            v-show="activeEntryId === entry.id"
            :key="JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value, partnerManage(entry.id)])"
            :active="activeEntryId === entry.id" :revision="importRevisions[entry.id]" :manage="partnerManage(entry.id)" :account="session.accountSetId.value"
            @import="openMasterDataImport({listKey:entry.id, type:entry.id === 'customer-material-price' ? 'customerMaterialPrice' : 'supplierMaterialPrice'})"
            @dirty="(value: boolean) => markPartnerDirty(entry.id, value)" />
        </template>
        <QualityWorkbench v-if="partnerTab('quality-drawing') && qualityAllowed('quality-drawing')"
          v-show="activeEntryId==='quality-drawing'" :key="qualityScope+'drawing'" :signal="qualitySignal"
          :paused="accountSetSwitching" engineering @published="id=>qualityPublication={id}"
          @writing="v=>markPartnerBusy('quality-drawing',v)" @dirty="v=>markPartnerDirty('quality-drawing',v)" />
        <template v-if="qualityAllowed(inspectionEntry)">
          <QualityWorkbench v-if="partnerTab(inspectionList)" v-show="tabs.activeTabId.value===inspectionList"
            :key="qualityScope+'list'" :signal="qualitySignal" :paused="accountSetSwitching"
            :history-revision="inspections.revision.value" :reserve="inspections.reserve"
            @release="inspections.removing.value=''" @removed="inspections.removed"
            @inspect="inspections.open" @writing="v=>markPartnerBusy(inspectionList,v)" />
          <InspectionReport v-for="tab in inspections.reports.value" :key="qualityScope+tab.id"
            v-show="tabs.activeTabId.value===tab.id" :active="tabs.activeTabId.value===tab.id" :signal="qualitySignal" :report-id="tab.billNo"
            :summary="tab.collaborationContext?.summary" :published-product="qualityPublication"
            :paused="accountSetSwitching || !!tab.billNo && inspections.removing.value===tab.billNo"
            @writing="value=>tab.pendingWrites=Number(value)" @dirty="value=>tab.dirty=value"
            @bound="(doc,changed)=>inspections.bind(tab,doc,changed)" @removed="inspections.removed"
            @create="tabs.activeTabId.value===tab.id && inspections.open()" @completed="inspections.completed(tab)" />
        </template>
        <template v-for="entry in salesEntries" :key="entry.id">
          <CatalogWorkspace v-if="entry.id === 'sales-catalog' && partnerTab(entry.id) && canOpenEntry(entry) && !accountSetSwitching"
            :key="catalogScope" v-show="activeEntryId === entry.id" :active="activeEntryId === entry.id"
            :account="session.accountSetId.value" :catalog="session.hasPermission(PERMISSIONS.SALES_CATALOG_READ)"
            :fitment="fitmentAllowed" :manage="session.hasPermission(fitmentPermissions.manage)"
            :shortcut="fitmentRequest" :revision="importRevisions['product-fitment']"
            @dirty="value => markPartnerDirty(entry.id, value)" @writing="markCatalogWriting"
            @import="type => openMasterDataImport({listKey:'product-fitment', type})" />
          <KitDesk v-else-if="entry.id === 'sales-kits' && partnerTab(entry.id) && canOpenEntry(entry)"
            :key="kitScope" v-show="activeEntryId === entry.id && !accountSetSwitching"
            :active="activeEntryId === entry.id && !accountSetSwitching"
            @dirty="markPartnerDirty(entry.id,$event)" @writing="markKitWriting" />
          <ShipmentPhotoPage v-else-if="entry.id === 'sales-shipment-photos' && partnerTab(entry.id) && canOpenEntry(entry)"
            :key="shipmentPhotoScope" v-show="activeEntryId === entry.id && !accountSetSwitching"
            :account="session.accountSetId.value" :active="activeEntryId === entry.id && !accountSetSwitching"
            :capture="session.hasPermission(PERMISSIONS.SALES_SHIPMENT_PHOTO_CAPTURE)" :view="session.hasPermission(PERMISSIONS.SALES_SHIPMENT_PHOTO_VIEW)"
            :manage="session.hasPermission(PERMISSIONS.SALES_SHIPMENT_PHOTO_VIEW) && session.hasPermission(PERMISSIONS.SALES_SHIPMENT_PHOTO_REVIEW)"
            :can-export="session.hasPermission(PERMISSIONS.SALES_SHIPMENT_PHOTO_VIEW) && session.hasPermission(PERMISSIONS.SALES_SHIPMENT_PHOTO_EXPORT)"
            @dirty="markPartnerDirty(entry.id,$event)" @writing="markShipmentPhotoWriting" />
          <ExportDocPage v-else-if="entry.id === 'sales-export-docs' && partnerTab(entry.id) && canOpenEntry(entry)"
            :key="exportDocScope" v-show="activeEntryId === entry.id && !accountSetSwitching"
            :account="session.accountSetId.value" :active="activeEntryId === entry.id && !accountSetSwitching"
            :manage="session.hasPermission(PERMISSIONS.SALES_EXPORT_DOC_MANAGE)" :can-export="session.hasPermission(PERMISSIONS.SALES_EXPORT_DOC_EXPORT)"
            @dirty="markPartnerDirty(entry.id,$event)" @writing="markExportDocWriting" />
          <component v-else-if="entry.id !== 'sales-shipment-photos' && entry.id !== 'sales-export-docs' && entry.id !== 'sales-kits' && entry.id !== 'sales-catalog' && partnerTab(entry.id) && canOpenEntry(entry) && (entry.id==='sales-inquiries' || !accountSetSwitching)"
            @dirty="(value:boolean)=>markPartnerDirty(entry.id,value)"
            :is="salesPages.get(entry.id)" v-show="activeEntryId === entry.id"
            :key="JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value, session.permissionCodes.value, entry.id])" />
        </template>
        <CostCenter v-if="steelCostingTab && steelCostingAllowed" v-show="activeEntryId === 'steel-costing'"
          :active="activeEntryId === 'steel-costing'" @dirty="markSteelCostingDirty"
          :key="steelCostingKey"/>
        <MasterDataImportPage
          :key="importScope"
          v-if="hasMasterDataImportTab && importAccess.some(Boolean)"
          v-show="activeEntryId === masterDataImportTabId"
          :active="activeEntryId === masterDataImportTabId"
          ref="masterDataImportPageRef"
          :tenant-name="session.tenantName.value"
          :account-set-code="session.accountSetCode.value"
          :general="importAccess[0]" :product-manage="importAccess[4]"
          :product-read="session.hasPermission(PERMISSIONS.MASTER_PRODUCT_READ)"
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
          v-show="activeEntryId === numberingRuleSettingsTabId"
          :can-manage="canManageNumberingRules"
          @dirty-change="markNumberingRuleSettingsDirty"
        />
        <UserManagementPage
          v-for="orgId in organizationTabs" v-show="activeEntryId === orgId"
          :key="session.accountSetId.value + orgId"
          @dirty-change="orgDirty(orgId,$event)" :initial-groups="['permission-matrix','role-permission-settings'].includes(orgId)"
          @sign-out="shellSession.accountChanged"
          :can-manage="canManageRolePermissions"
          :current-account-set-code="session.accountSetCode.value"
        />
        <template v-for="entry in plantEntries" :key="entry.id">
          <h1 v-if="entry.id === 'in-transit-receive' && activeEntryId === entry.id && partnerTab(entry.id) && canOpenEntry(entry) && !accountSetSwitching"
            class="desktop-receive-title">{{ entry.label }}</h1>
          <WeldingDesk v-if="entry.id === 'welding-sop' && partnerTab(entry.id) && canOpenEntry(entry)"
            :key="weldingKey" v-show="activeEntryId === entry.id && !accountSetSwitching"
            :active="activeEntryId === entry.id && !accountSetSwitching"
            @dirty="markPartnerDirty(entry.id,$event)" @writing="markWeldingWrite" />
          <RoutingDesk v-else-if="entry.id === 'production-routing' && partnerTab(entry.id) && canOpenEntry(entry)"
            :key="routingKey" v-show="activeEntryId === entry.id && !accountSetSwitching"
            :active="activeEntryId === entry.id && !accountSetSwitching"
            :target="routingTarget" @consumed="routingTarget=undefined"
            @dirty="markPartnerDirty(entry.id,$event)" @writing="markRoutingWrite" />
          <component v-else-if="entry.id !== 'welding-sop' && entry.id !== 'production-routing' && partnerTab(entry.id) && canOpenEntry(entry) && !accountSetSwitching"
            @tab-title="(value:string)=>updateMasterTabTitle(entry.id,value)"
            :is="plantPages.get(entry.id)" v-bind="plantPages.get(entry.id) === TransitDesk && entry.id !== 'in-transit' ? {entryId:entry.id} : {}" :key="steelCostingKey + entry.id" v-show="activeEntryId === entry.id"
            :active="activeEntryId === entry.id" @dirty="(value:boolean)=>markPartnerDirty(entry.id,value)"
            @leave="tabs.closeNow(entry.id)" />
        </template>
        <BusinessParamsPage v-if="partnerTab('business-params') && session.hasPermission(PERMISSIONS.SYSTEM_BUSINESS_PARAMS_READ)"
          v-show="activeEntryId === 'business-params'" :paused="accountSetSwitching"
          :key="JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value])" />
        <ExportTemplatePage v-if="partnerTab('export-template-settings') && canManagePrintTemplates"
          :key="session.accountSetId.value" v-show="activeEntryId === 'export-template-settings' && !accountSetSwitching"
          :active="activeEntryId === 'export-template-settings' && !accountSetSwitching"
          @dirty="markPartnerDirty('export-template-settings',$event)" @writing="markTemplateWriting" />
        <ApiTokensPage v-if="activeEntryId === 'api-tokens' && session.isPlatformAdmin.value && !accountSetSwitching"
          :key="JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value])"
          :account-set-id="session.accountSetId.value" :is-platform-admin="session.isPlatformAdmin.value"
          @writing="markTokenWriting" />
        <RulesPage v-if="activeEntryId === 'rules'" />
        <template v-else-if="activeEntryId !== 'api-tokens' && activeEntryId !== 'business-params' && activeEntryId !== 'export-template-settings' && !plantPages.has(activeEntryId) && !salesPages.has(activeEntryId) && !qualityEntries.some(e=>e.id===activeEntryId) && !organizationTabs.includes(activeEntryId) && !partnerEntries.some(e => e.id === activeEntryId) && activeEntryId !== 'steel-costing' && activeEntryId !== masterDataImportTabId && activeEntryId !== numberingRuleSettingsTabId">
        <DocumentTabHost :key="tabs.activeTabId.value" :tab="tabs.activeTab.value" @reload="refreshTab(tabs.activeTab.value)"
          @dismiss="tabs.activeTab.value.collaborationContext = undefined" @create="newSibling">
        <CapabilityBoundaryNotice v-if="activeDocumentReadAllowed" :entry-id="activeEntryId" />
        <AppNoPermission v-if="!activeDocumentReadAllowed" :code="activeReadCode" />
        <WorkbenchPage v-else-if="tabs.activeTab.value.kind === 'home'"
          :account="[session.tenantName.value, session.accountSetCode.value].filter(Boolean).join(' · ')"
          :entries="homeQuickGroups" :recent="recentPages" :preferences="workbenchPrefs" :saving="saving"
          :summary="summary" :layout-error="layoutError" :summary-error="summaryError"
          @open="openWorkbenchEntry" @document="openWorkbenchDocument" @resume="resumePage"
          @toggle="toggle" @move="reorder" @save="layout" @reload="layout()" @refresh="refreshWorkbench">
          <template #search>
            <HomeFeatureSearch :switching="accountSetSwitching" v-model="keyword" :groups="homeSearchGroups" @open="openHomeSearchEntry" @direct="openDirect" />
          </template>
        </WorkbenchPage>
        <ReleaseNotesPage v-else-if="activeEntryId === 'changelog'" />
        <div v-else-if="tabs.activeTab.value.kind === 'panel'" class="panel-page">
          <h2>{{ tabs.activeTab.value.title }}</h2>
          <div class="empty-shell">请选择功能名称、查询小按钮或直达新增入口继续。</div>
        </div>
        <div v-else-if="tabs.activeTab.value.kind === 'shell' && !implementedShellEntryIds.has(activeEntryId)" class="panel-page">
          <h2>{{ tabs.activeTab.value.title }}</h2>
          <div class="empty-shell">首版范围裁剪：该入口仅保留壳层，不进入深层业务页。</div>
        </div>
        <AccountSetSettingsPage
          v-else-if="activeEntryId === 'account-set-settings'"
          :account-sets="accountSets"
          :current-account-set-code="session.accountSetCode.value"
          :is-admin="session.isPlatformAdmin.value"
          :tenant-admin="session.userRoleCode.value === 'ADMIN'"
          :can-manage="isAdminUser"
          :can-maintain="session.hasPermission(PERMISSIONS.SYSTEM_ACCOUNT_SET_MANAGE)"
          @account-sets-changed="replaceAccountSets"
          @account-set-switch-requested="requestAccountSetSwitch"
        />
        <OpeningStockPage
          v-else-if="activeEntryId === 'opening-stock-settings'"
        />
        <SecuritySettingsPage
          v-else-if="activeEntryId === 'security-settings'"
          :can-manage="canManageSecuritySettings"
          @password-policy-updated="activePasswordPolicy = $event"
        />
        <NotificationProviderSettingsPage
          v-else-if="activeEntryId === 'notification-provider-settings'"
          :can-manage="canManageNotificationProviderSettings"
        />
        <PrintSettingsView v-else-if="activeEntryId === 'print-template-settings' && canManagePrintTemplates"
          :templates="printTemplates" :types="printDocumentOptions" :roles="printRoleOptions" :busy="printBusy"
          :message="printTemplateMessage" :designing="printDesigning" :dirty="printTemplateEdited" :title="printDesignTitle"
          @action="templateAction" @back="printDesigning=false;printTemplateEdited=false;printTemplateMessage=''">
          <template #actions="{ back }">
            <ActionBar desk :actions="[
              defineAction('save', { label: '保存草稿', title: printReason, enabled: !printBusy && printTemplatesReady && !printTemplateForm.isBuiltin && !!printTemplateForm.editLayout, testId: 'print-template-save', run: () => saveActivePrintTemplate() }),
              defineAction('publish', { title: printReason, enabled: !printBusy && printTemplatesReady && !printTemplateForm.isBuiltin && !!printTemplateForm.hasDraft && !printTemplateEdited, testId: 'print-template-publish', run: () => persistPrintTemplate('publish') }),
              defineAction('showList', { label: '返回列表', title: printReason, enabled: !printBusy, run: () => back() }),
              defineAction('cloneTemplate', { menuOnly: true, title: printReason, enabled: !printBusy && printTemplatesReady && !inactivePrintRole, testId: 'print-template-copy', run: () => copyActivePrintTemplate() }),
              defineAction('defaultTemplate', { menuOnly: true, title: printReason, enabled: !printBusy && printTemplatesReady && !printTemplateForm.isBuiltin && printTemplateForm.enabled && !printTemplateEdited, testId: 'print-template-default', run: () => persistPrintTemplate('default') }),
              defineAction('restoreTemplate', { menuOnly: true, title: printReason, enabled: !printBusy && printTemplatesReady && !printTemplateEdited, testId: 'print-template-restore', run: () => persistPrintTemplate('restore') }),
              defineAction('templateHistory', { menuOnly: true, title: printReason, enabled: !printBusy && printTemplatesReady && !printTemplateForm.isBuiltin, run: () => persistPrintTemplate('history') })
            ]" />
          </template>
          <PrintTemplateDesigner v-if="printTemplatesReady && !accountSetSwitching" ref="designer"
            :key="printDesignerKey"
            :form="printTemplateForm" :capability="printCapability" :busy="printBusy" :dirty="printTemplateEdited"
            :trade="(printCapability?.supportsDisplayMode.length ?? 0)>1"
            :can-read="canReadPrint" :read-reason="printReadCode && permissionReason(printReadCode)"
            @edit="printTemplateEdited=true" @copy="copyActivePrintTemplate">
            <template #metadata>
              <label>
                作用范围
                <select v-model="printTemplateForm.roleCode" :disabled="printBusy || !printRoleOptions || printTemplateForm.isBuiltin || !printTemplateForm.editLayout || printTemplateForm.enabled" @change="printTemplateEdited = true" data-testid="print-template-role-code">
                  <option value="">通用</option>
                  <option v-if="inactivePrintRole" disabled :value="printTemplateForm.roleCode">{{ roleLabel(printRoleOptions,printTemplateForm.roleCode) }}</option>
                  <option v-for="role in printRoleOptions" :key="role.code" :value="role.code">{{ role.label }}</option>
                </select>
              </label>
              <label>
                模板名称
                <input v-model="printTemplateForm.templateName" maxlength="120" :disabled="printBusy || printTemplateForm.isBuiltin || !printTemplateForm.editLayout || printTemplateForm.enabled" data-testid="print-template-name" @input="printTemplateEdited = true" />
              </label>
              <label><input v-model="printTemplateForm.isDefault" :disabled="printBusy || printTemplateForm.isBuiltin || !printTemplateForm.editLayout || activeTemplateDefault" type="checkbox" @change="printTemplateEdited = true" />发布时设为默认</label>
            </template>
          </PrintTemplateDesigner>
        </PrintSettingsView>
        <BomQueryPage v-else-if="tabs.activeTabId.value === 'bom-query'"
          :key="session.masterDataSessionKey.value" :seed="bomSeed" :manage="session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE)" />
        <ReportQueryPage
          v-else-if="activeReportDefinition"
          :key="activeReportDefinition.entryId"
          :definition="activeReportDefinition"
          :account-set-key="session.accountSetId.value || session.accountSetCode.value"
          @open-document="openReportSourceDocument"
          @notify-order="openDeliveryNoticeFromSalesOrder"
          @plan-order="planOrderLine"
        />
        <VendorPool ref="poolRef" v-else-if="['outsourcing-vendor-pool','outsourcing-material-return-list'].includes(tabs.activeTabId.value)"
          :returns="tabs.activeTabId.value === 'outsourcing-material-return-list'" />
        <DataListPage ref="directList"
          :refresh-revision="importRevisions[tabs.activeTabId.value]"
          @query-bom="openBomQuery"
          v-else-if="tabs.activeTab.value.kind === 'list' || tabs.activeTab.value.kind === 'report' || Boolean(documentTypeByListTabId(tabs.activeTabId.value))"
          :list-key="tabs.activeTabId.value"
          :saved-product-filters="savedProductFilters"
          @product-filters="savedProductFilters = $event"
          @open-dictionary="openMaterialDictionary"
          :pending-todo="activePendingTodo"
          @clear-pending-todo="delete pendingTodosByList[tabs.activeTabId.value]"
          @clear-stock-alert-product="stockAlertProductContext = null"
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
          :audit-state="masterAuditState(activeMasterRecord)"
          @attachment-blocked="setMasterAttachmentBlocked"
          :product-id="activeMasterRecord.productId"
          :account="session.accountSetId.value"
          @open-routing="openRouting"
          @cost-dirty="markRecordCostDirty"
          :original-code="activeMasterRecord.originalCode"
          :version="activeMasterRecord.version"
          :saving="activeMasterRecord.saving"
          :attachment-edited-groups="activeMasterRecord.attachmentDirtyGroups"
          :can-read-attachments="session.hasPermission(PERMISSIONS.MASTER_PRODUCT_READ) || session.hasPermission(PERMISSIONS.INVENTORY_STOCK_VIEW)"
          :copied-without-attachments="activeMasterRecord.copiedWithoutAttachments"
          :editing="activeMasterRecord.editing"
          :read-only="activeMasterRecord.readOnly"
          :persisted="Boolean(activeMasterRecord.originalCode)"
          :dirty="activeMasterRecordDirty"
          :master-type="activeMasterRecord.type"
          :status-updating="activeMasterRecord.statusUpdating"
          :version-valid="!activeMasterRecord.sparsePatch || activeMasterRecord.version !== null"
          :can-maintain="canMaintainActiveMasterRecord"
          :can-view-stock-alert="session.hasPermission(PERMISSIONS.INVENTORY_STOCK_VIEW)"
          :allow-delete="activeMasterRecord.allowDelete && canActOnMaster(activeMasterRecord, 'delete')"
          :title="activeMasterRecord.title"
          :fields="overrideAccess(activeMasterRecord.fields,canSetOverrides)"
          :form="activeMasterRecord.form"
          :original-form="activeMasterRecord.originalForm"
          :error="activeMasterRecord.error"
          @cancel="cancelActiveMasterRecord"
          @new-record="openNewActiveMasterRecord"
          @copy-record="copyActiveProduct"
          @save="saveActiveMasterRecord"
          @audit="auditActiveMasterRecord"
          @reverse-audit="reverseAuditActiveMasterRecord"
          @toggle-status="toggleActiveMasterStatus"
          @delete-record="deleteActiveMasterRecord"
          @edit-record="editActiveMasterRecord"
          @update-field="updateActiveMasterField"
          @update-attachment="updateActiveMasterAttachment"
          @attachment-busy="setMasterAttachmentBusy"
          @open-stock-alert="openActiveProductStockAlert"
        />
        <SalesOrderForm
          v-else-if="isSalesOrderForm"
          ref="salesOrderFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList('sales-order-form')"
          @override-lock="overrideActiveDocumentLock"
          @push-down-delivery-notice="openDeliveryNoticeFromSalesOrder"
          @request-open-document="openDocumentFromModule"
        />
        <SalesQuoteForm
          v-else-if="isSalesQuoteForm"
          ref="salesQuoteFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(salesQuoteTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <SalesOutForm
          v-else-if="activeEntryId === outboundTabId"
          ref="outboundFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(outboundTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <SalesReturnForm
          v-else-if="activeEntryId === salesReturnTabId"
          ref="salesReturnFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(salesReturnTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <DeliveryNoticeForm
          v-else-if="activeEntryId === deliveryNoticeTabId"
          ref="deliveryNoticeFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(deliveryNoticeTabId)"
          @override-lock="overrideActiveDocumentLock"
          @push-down-sales-out="openOutboundFromDeliveryNotice"
          @request-open-document="openDocumentFromModule"
        />
        <PurchaseOrderForm
          v-else-if="activeEntryId === purchaseOrderTabId"
          ref="purchaseOrderFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(purchaseOrderTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <PurchaseInForm
          v-else-if="activeEntryId === purchaseInTabId"
          ref="purchaseInFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(purchaseInTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <PurchaseRequisitionForm
          v-else-if="activeEntryId === purchaseRequisitionTabId"
          ref="purchaseRequisitionFormRef"
          :cache="requisitionCache"
          @open-order="billNo => openDocumentFromList({type:'purchaseOrder',row:{billNo}})"
          :title="activeFormTitle"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="tabs.closeNow(tabs.activeTabId.value)"
        />
        <CashTransferForm
          v-else-if="activeEntryId === cashTransferTabId"
          ref="cashTransferFormRef"
          :title="activeFormTitle"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <PurchaseReturnForm
          v-else-if="activeEntryId === purchaseReturnTabId"
          ref="purchaseReturnFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(purchaseReturnTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <MaterialIssueForm
          v-else-if="activeEntryId === materialIssueTabId"
          ref="materialIssueFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(materialIssueTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
          @request-push-material-scrap="pushMaterialScrapFromIssue"
        />
        <MaterialReturnForm
          v-else-if="activeEntryId === materialReturnTabId"
          ref="materialReturnFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(materialReturnTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <MaterialScrapForm
          v-else-if="activeEntryId === materialScrapTabId"
          ref="materialScrapFormRef"
          :title="activeFormTitle"
          :subtitle="pageSubtitle"
          :status-class="tabs.activeTab.value.kind"
          :locked="materialScrapFormLocked"
          :lock-message="materialScrapFormLockMessage"
          :can-override-lock="materialScrapCanOverrideLock"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :account-set-key="session.accountSetId.value || session.accountSetCode.value"
          :has-permission="session.hasPermission"
          @override-lock="overrideActiveDocumentLock"
          @request-start-new="newSibling"
        />
        <ProductInForm
          v-else-if="activeEntryId === productInTabId"
          ref="productInFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(productInTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <BomForm
          @query-bom="openBomQuery"
          v-else-if="activeEntryId === bomFormTabId"
          ref="bomFormRef"
          :title="activeFormTitle"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="showDocumentList('bom-list')"
        />
        <ProductionPlanForm
          v-else-if="activeEntryId === productionPlanTabId"
          ref="productionPlanFormRef"
          :title="activeFormTitle"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @show-existing="showDocumentList('production-plan-list')"
        />
        <ProductionTaskForm
          v-else-if="activeEntryId === productionTaskTabId"
          ref="productionTaskFormRef"
          :key="session.accountSetId.value || session.accountSetCode.value"
          @new-task="openCreateListRecord({listKey:'production-task-form-list'})"
          :title="activeFormTitle"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          :has-permission="session.hasPermission"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
          @request-open-document="openDocumentFromModule"
        />
        <OutsourcingDocumentForm
          v-else-if="activeEntryId === outsourcingWorkOrderTabId"
          ref="outsourcingWorkOrderFormRef"
          kind="workOrder"
          :title="activeFormTitle"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OutsourcingDocumentForm
          v-else-if="activeEntryId === outsourcingIssueTabId"
          ref="outsourcingIssueFormRef"
          kind="issue"
          :title="activeFormTitle"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OutsourcingDocumentForm
          v-else-if="activeEntryId === outsourcingReceiptTabId"
          ref="outsourcingReceiptFormRef"
          kind="receipt"
          :title="activeFormTitle"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OutsourcingDocumentForm
          v-else-if="activeEntryId === outsourcingReturnTabId"
          ref="outsourcingReturnFormRef"
          kind="return"
          :title="activeFormTitle"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OutsourcingDocumentForm
          v-else-if="activeEntryId === outsourcingScrapTabId"
          ref="outsourcingScrapFormRef"
          kind="scrap"
          :title="activeFormTitle"
          :dirty="Boolean(tabs.activeTab.value.dirty)"
          @mark-dirty="markActiveDirty"
          @clear-dirty="clearActiveDirty"
        />
        <OtherStockInForm
          v-else-if="activeEntryId === otherStockInTabId"
          ref="otherStockInFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(otherStockInTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <OtherStockOutForm
          v-else-if="activeEntryId === otherStockOutTabId"
          ref="otherStockOutFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(otherStockOutTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <StockTransferForm
          v-else-if="activeEntryId === stockTransferTabId"
          ref="stockTransferFormRef"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(stockTransferTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <StockCountForm
          v-else-if="activeEntryId === stockCountTabId"
          ref="stockCountFormRef"
          variant="count"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(stockCountTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <StockCountForm
          v-else-if="activeEntryId === stockCountGainTabId"
          ref="stockCountGainFormRef"
          variant="gain"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(stockCountGainTabId)"
          @override-lock="overrideActiveDocumentLock"
          @request-open-document="openDocumentFromModule"
        />
        <StockCountForm
          v-else-if="activeEntryId === stockCountLossTabId"
          ref="stockCountLossFormRef"
          variant="loss"
          :title="activeFormTitle"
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
          @show-existing="showDocumentList(stockCountLossTabId)"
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
        </DocumentTabHost>
        </template>
      </section>
    </main>
    <Bell :key="collab.scope.value" :user="session.authenticatedUsername.value"
      :account="collab.available.value ? session.accountSetId.value : ''" @rail-width="railWidth = $event" @jump="jumpCollab" />
    <div v-if="tabs.overflowMessage.value" ref="overflowModal" class="modal-mask" data-testid="tab-overflow-modal">
      <div class="dialog">
        <ModalClose @close="tabs.clearOverflow" />
        <h3>提示</h3>
        <p>{{ tabs.overflowMessage.value }}</p>
        <button class="primary-action" type="button" @click="tabs.clearOverflow">确定</button>
      </div>
    </div>
    <PasswordChangeDialog ref="passwordChangeDialogRef" :password-policy="activePasswordPolicy" @changed="handlePasswordChanged" />
  </div>
</template>
<script setup lang="ts">
import { permissionReason } from "../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS, DOCUMENT_PERMISSION_MAP } from "../shared/standards/permissions/permissionCatalog.generated.ts"
import AppNoPermission from "../components/ui/AppNoPermission.vue"
import { documentRights } from "./documentPermissions"

import { appFeedback } from "../components/ui/useAppFeedback.ts";
import AppFeedbackHost from "../components/ui/AppFeedbackHost.vue"
import AppConfirmHost from "../components/ui/AppConfirmHost.vue"

import { clientUuid } from "../services/clientUuid.ts";
import { snapshot as tradeSnapshot, sourceFx } from "./trade";
import { asyncPage } from "./asyncPage";
import { computed, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, watch } from "vue";
import "../styles/shell.css";
import { fitmentBookmark, type MobilePage } from "../modules/mobile/mobileModel";
import ShellBrand from "../modules/shell/ShellBrand.vue";
import ShellIcon from "../modules/shell/ShellIcon.vue";
import {
  defaultPrintTemplateForm,
  normalizeDocumentCurrency,
  printTemplateDocumentTypes,
  type PendingPushLine,
} from "./documentModel";
import CapabilityBoundaryNotice from "../components/CapabilityBoundaryNotice.vue";
import { deliveryPolicyForEntry, deliveryCatalogEntryId, isDeliveryEntryAccessible, deliveryEntryLabel, entryNotice } from "./deliveryEntryPolicy";
import { inspectionTabs, inspectionEntry, inspectionList } from "../modules/quality/inspectionTabs";
import { qualityTarget } from "../modules/collaboration/collaboration";
import { excludedModules, moduleCatalog } from "../modules/catalog";
import { hasEntryPermission, isMaterialDictionary, showInNavigation, type MaterialDictionary, type ProductFilters } from "../modules/master-data/materialNavigation";
import type { SearchHit } from "../services/workspaceApi";
import { isRoutableDocument } from "../services/documentApi";
import DataListPage from "../components/DataListPage.vue";
import { masterDataBatchBusy } from "../modules/master-data/useMasterDataMaintenance";
import { useReadChannel } from "../modules/master-data/useReadChannel";
import { fieldOptionValue } from "../components/fields/fieldOptions";
import OtherStockInForm from "../modules/inventory/other-stock-in/OtherStockInForm.vue";
import OtherStockOutForm from "../modules/inventory/other-stock-out/OtherStockOutForm.vue";
import StockCountForm from "../modules/inventory/stock-count/StockCountForm.vue";
import StockTransferForm from "../modules/inventory/stock-transfer/StockTransferForm.vue";
import MaterialIssueForm from "../modules/production/material-issue/MaterialIssueForm.vue";
import MaterialReturnForm from "../modules/production/material-return/MaterialReturnForm.vue";
import MaterialScrapForm from "../modules/production/material-scrap/MaterialScrapForm.vue";
import BomForm from "../modules/production/bom/BomForm.vue";
import ProductionPlanForm from "../modules/production/production-plan/ProductionPlanForm.vue";
import ProductionTaskForm from "../modules/production/production-task/ProductionTaskForm.vue";
import ProductInForm from "../modules/production/product-in/ProductInForm.vue";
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
import { fetchMasterCandidates } from "../services/masterCandidateApi";
import MasterDataRecordPage from "../modules/master-data/MasterDataRecordPage.vue";
import { productAttachmentFields, productAttachmentGroup, type ProductAttachmentGroup } from "../modules/master-data/product/attachments";
import { overrideFields, overrideAccess, overrideValue, maySetOverrides, serializeCreateOverrides } from "../modules/master-data/product/overrides";
import { isProductReferencePriceField, normalizeProductReferencePrice } from "../modules/master-data/product/referencePrice";
import { stockAlertListEntry, type StockAlertProductContext } from "../modules/inventory/stock-alert/definition";
import "../modules/sales/catalog-core/sales.css";
import { fitmentPermissions, masterDataDefinitions } from "../modules/master-data/registry";
import { canAuditMasterDraft, isMasterDataDraft, masterVersion, type MasterAuditState, canEditMasterDataRecord, isMasterDataFieldEditable, isMasterDataAudited } from "../modules/master-data/auditedMaintenance";
import MasterDataImportPage from "../modules/master-data/import/MasterDataImportPage.vue";
import { masterDataImportDefinitionForList } from "../modules/master-data/import/importRegistry";
import { reportDefinitionForEntryId } from "../modules/reports/reportRegistry";
import type { ReportSourceOpenRequest } from "../modules/reports/reportTypes";
import type { MasterDataField } from "../modules/master-data/types";
import PasswordChangeDialog from "../modules/system/auth/PasswordChangeDialog.vue";
import { backendStatusLabel, formatAmount, formatQty } from "../modules/shell/formatters";
import type { useShellSession } from "../modules/shell/useShellSession";
import DocumentTabHost from "../modules/workspace/DocumentTabHost.vue";
import { readScope } from "../services/readScope";
import { onDocumentMutated } from "../modules/workspace/workspaceEvents";
import { tabSessions, type WorkTab, type CollaborationContext } from "../stores/tabs";
import QuickHelp from "../modules/shell/QuickHelp.vue";
import { ReleaseNotesEntry, ReleaseNotesPage } from "../modules/changelog";
import HomeFeatureSearch from "../modules/shell/HomeFeatureSearch.vue";
import { fitmentShortcut, implementedShellEntryIds, isImplementedHomeEntry, searchHomeNavigation } from "../modules/shell/homeNavigation";
import { homePendingTodoDefinitions, type HomePendingTodoDefinition, type PendingTodoContext } from "../modules/shell/homePendingTodos";
import WorkbenchPage from "../modules/workbench/WorkbenchPage.vue";
import PinButton from "../modules/workbench/PinButton.vue";
import { useWorkbench } from "../modules/workbench/useWorkbench";
import { remember, type Recent } from "../modules/workbench/model";
import { weldingIdentity } from "../modules/production/welding-sop-core/weldingApi";
import { clearDocumentSessionState } from "../modules/documents/useDocumentModule";
import {renamePrintTemplate,archivePrintTemplate} from "../services/documentApi";
import ActionBar from "../components/ActionBar.vue";
import { defineAction } from "../components/actions/actionRegistry";
import { roleChoices, roleLabel } from "../modules/print/printRoles";
import {isPrintLayoutV2} from "../modules/print/printLayout";
import {widths} from "../modules/print/printMillimeters";
import { validateDraftLayoutLocally } from "../modules/print/printPagination";
import { acquireDocumentLock, fetchDocumentLockStatus, fetchDocumentDetail, fetchPrintTemplateRoleOptions, type PrintRoleOption, fetchPrintTemplates, getPrintCapabilities, overrideDocumentLock, releaseDocumentLock, clonePrintTemplate, savePrintDraft, publishPrintTemplate, setPrintDefault, type PrintCapability, type DocumentDetail, type DocumentLockState, type DownstreamDocumentRef, type PrintTemplateConfig } from "../services/documentApi";
import { hasDocumentPermission, type DocumentPermissionAction } from "./documentPermissions";
import type { RoutableDocumentType as OpenableDocumentType } from "../services/documentApi";
import { fetchListRows, auditMasterData, createMasterData, deleteMasterData, patchMasterData, reverseAuditMasterData, setMasterDataStatus, updateMasterData, type MasterDataPatchValue } from "../services/listApi";
import { fetchSalesOrderDetail } from "../services/salesOrderApi";
import { pushDownMaterialIssueScrap } from "../services/productionApi";
import { switchCurrentAccountSet, type SystemAccountSet } from "../services/systemApi";
import { usePreferenceStore } from "../stores/preferences";
import { usePermission } from "../shared/standards/permissions/usePermission";
import { useSessionStore } from "../stores/session";
import { type LeaveApproval, type WorkTabKind, useTabStore } from "../stores/tabs";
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
  attachmentBlocked: boolean;
  recordSession: string;
  recordAccount: string;
  draftCheckContext?: string;
  attachmentDirtyGroups: ProductAttachmentGroup[];
  copiedWithoutAttachments: boolean;
  maintainPermission: string;
  allowDelete: boolean;
  fields: MasterDataField[];
  form: Record<string, string>;
  originalForm: Record<string, string>;
  error: string;
}
import { bindProductionOwner, resetProductionAttempts } from "../services/productionRetry";
const InspectionReport = asyncPage(() => import("../modules/quality/InspectionReport.vue"));
const QualityWorkbench = asyncPage(() => import("../modules/quality/QualityWorkbench.vue"));
const ReportQueryPage = asyncPage(() => import("../components/report/ReportQueryPage.vue"));
const BomQueryPage = asyncPage(() => import("../modules/production/bom/BomQueryPage.vue"));
const VendorPool = asyncPage(() => import("../modules/outsourcing/VendorPool.vue"));
const CustomerMaterialPricePage = asyncPage(() => import("../modules/master-data/partner-price/CustomerMaterialPricePage.vue"));
const SupplierMaterialPricePage = asyncPage(() => import("../modules/master-data/partner-price/SupplierMaterialPricePage.vue"));
const CatalogWorkspace = asyncPage(() => import("../modules/shell/CatalogWorkspace.vue"));
const ExportTemplatePage = asyncPage(() => import("../modules/sales/catalog-core/ExportTemplatePage.vue"));
const InquiryWorkbenchPage = asyncPage(() => import("../modules/sales/catalog-core/InquiryWorkbenchPage.vue"));
const ProspectPoolDrawer = asyncPage(() => import("../modules/sales/catalog-core/ProspectPoolDrawer.vue"));
const CostCenter = asyncPage(() => import("../modules/master-data/costing/CostCenter.vue"));
const RulesPage = asyncPage(() => import("../modules/shell/RulesPage.vue"));
const NotificationProviderSettingsPage = asyncPage(() => import("../modules/system/notification/NotificationProviderSettingsPage.vue"));
const AccountSetSettingsPage = asyncPage(() => import("../modules/system/account-set/AccountSetSettingsPage.vue"));
const NumberingRuleSettingsPage = asyncPage(() => import("../modules/system/numbering/NumberingRuleSettingsPage.vue"));
const OpeningStockPage = asyncPage(() => import("../modules/inventory/opening-stock/OpeningStockPage.vue"));
const TransitDesk = asyncPage(() => import("../modules/inventory/plant-transfer-core/TransitDesk.vue"));
const ReceiveDesk = asyncPage(() => import("../modules/inventory/plant-transfer-core/ReceiveDesk.vue"));
const ShipmentPhotoPage = asyncPage(() => import("../features/shipment-photo/ShipmentPhotoPage.vue"));
const ExportDocPage = asyncPage(() => import("../modules/sales/export-doc-core/ExportDocPage.vue"));
const KitDesk = asyncPage(() => import("../modules/sales/kit-core/KitDesk.vue"));
const RoutingDesk = asyncPage(() => import("../modules/production/routing/RoutingDesk.vue"));
const routingTarget = ref<{id?:string;code:string}>();
function openRouting(id?:string) {
  const entry=plantEntries.find(e=>e.id==="production-routing");
  if(accountSetSwitching.value || !entry || !canOpenEntry(entry)) return;
  routingTarget.value={id,code:activeMasterRecord.value?.originalCode || ""};
  void openEntry(entry);
}
const WeldingDesk = asyncPage(() => import("../modules/production/welding-sop-core/WeldingDesk.vue"));
const RelayDesk = asyncPage(() => import("../modules/inventory/plant-transfer-core/RelayDesk.vue"));
const ApiTokensPage = asyncPage(() => import("../modules/system/api-tokens/ApiTokensPage.vue"));
const BusinessParamsPage = asyncPage(() => import("../modules/system/business-params/BusinessParamsPage.vue"));
const SecuritySettingsPage = asyncPage(() => import("../modules/system/security/SecuritySettingsPage.vue"));
const UserManagementPage = asyncPage(() => import("../modules/system/user/UserManagementPage.vue"));
const PrintSettingsView = asyncPage(() => import("../modules/print/PrintSettingsView.vue"));
const PrintTemplateDesigner = asyncPage(() => import("../modules/print/PrintTemplateDesigner.vue"));

const session = useSessionStore();
const { canPlatform } = usePermission();
watch([session.accountSetId,session.masterDataSessionKey], ([account],_,cleanup) => {
  session.accountTimeZone.value="Asia/Shanghai";
  if (!account) return;
  const controller=new AbortController();
  let offset=0;
  async function syncDate() {
    session.calendarClock.value=Date.now()+offset;
    try {
      const response=await fetch("/api/documents/calendar",{signal:controller.signal,headers:{"X-Account-Set-Id":account}});
      if (!response.ok) return;
      const calendar=await response.json();
      if (!controller.signal.aborted && calendar.timeZone) {
        session.accountTimeZone.value=calendar.timeZone;
        const server=Date.parse(response.headers.get("Date") ?? "");
        if (Number.isFinite(server)) offset=server-Date.now();
        session.calendarClock.value=Date.now()+offset;
      }
    } catch { /* Saving always checks the account date on the server. */ }
  }
  void syncDate();
  const timer=window.setInterval(()=>{session.calendarClock.value=Date.now()+offset;},30000);
  window.addEventListener("focus",syncDate);
  cleanup(()=>{controller.abort();window.clearInterval(timer);window.removeEventListener("focus",syncDate);});
},{immediate:true});
watch(() => [session.accountSetId.value, session.masterDataSessionKey.value, session.loginEpoch.value,
  session.permissionCodes.value.join("|")], resetProductionAttempts, {flush:"sync"});
import {modalLayer} from "../modules/workspace/overlayStack";
const tabs = useTabStore();
const recordScopes = ref(new Map<string, string[]>());
const turning = ref(false);
watch(() => [session.masterDataSessionKey.value, session.accountSetId.value, session.permissionCodes.value.join("|")],
  () => recordScopes.value.clear(), {flush:"sync"});
provide("setRecordSequence", (type:string, bills:string[]) => {
  if (bills.length) recordScopes.value.set(type, [...bills]);
  else recordScopes.value.delete(type);
});
provide("recordSequence", computed(() => {
  const active = tabs.activeTab.value;
  const type = active.documentType as OpenableDocumentType | undefined;
  const key = active.listKey || type || "";
  const bills = recordScopes.value.get(key) ?? [];
  const current = bills.indexOf(active.billNo ?? "") + 1;
  return {
    current, total:bills.length, busy: turning.value || active.loadingDetail || active.settling || Boolean(active.pendingWrites),
    async go(page:number) {
      const no = bills[page - 1];
      if (!no || !current || active.settling || active.pendingWrites || active.loadingDetail || turning.value || tabs.activeTab.value !== active || recordScopes.value.get(key) !== bills) return;
      turning.value = true;
      try {
        if (active.listKey) await openCreateListRecord({listKey:active.listKey,row:active.listKey==="bom-list" ? {id:no} : {billNo:no}});
        else if (type) await openDocumentFromModule({type,billNo:no});
      } finally { turning.value = false; }
    }
  };
}));
const overflowModal=ref<HTMLElement>();
watch(overflowModal,(el,_,cleanup)=>{if(el) cleanup(modalLayer(el,()=>tabs.clearOverflow()));},{flush:"post"});
watch(tabs.pendingCloseTab, async pending => {
  if (!pending) return;
  const discard = await appFeedback.confirm({
    title: "关闭确认", message: pending.title + " 有未保存内容，关闭后将丢失本次修改。",
    danger: true, confirmLabel: "不保存", cancelLabel: "继续编辑"
  });
  if (tabs.pendingCloseTab.value !== pending) return;
  if (!discard || pending.pendingWrites || pending.settling) tabs.cancelClose();
  else closePendingTabWithoutSaving();
});
onBeforeUnmount(bindProductionOwner(() => tabs.activeTab.value));
const stopMutations = onDocumentMutated(event => {
  if (event.accountSetId !== session.accountSetId.value) return;
  if (["outsourcingIssue","outsourcingIn","outsourcingReturn","outsourcingScrap"].includes(event.documentType)
      && ["approved","unapproved"].includes(event.action)) {
    const active=tabs.activeTab.value;
    if (active.documentType==="outsourcingWorkOrder" && !active.dirty && !active.pendingWrites && !active.settling)
      outsourcingWorkOrderFormRef.value?.refreshExecution();
  }
  const tab = tabs.tabs.value.find(t=>t.documentType===event.documentType && t.billNo===event.billNo);
  if (!tab) return;
  if (["approved","voided","deleted"].includes(event.action)) {
    const type = documentTypeByFormTabId(tab.entryId ?? tab.id);
    if (type && tab.lockedObjectId && !tab.lockReadOnly) void releaseDocumentLock(type,tab.lockedObjectId);
    tab.lockedObjectId = undefined;
    tab.lockReadOnly = false;
    tab.lockCanOverride = false;
    tab.lockMessage = "";
  }
  if (event.action==="deleted") {
    if (tab.dirty && tab.id !== tabs.activeTabId.value) {
      tab.externallyDeleted=true;
      tab.externalConflict=true;
      tab.stale=false;
    } else tabs.closeNow(tab.id);
  } else if (tab.id !== tabs.activeTabId.value) {
    if (tab.dirty || tab.externalConflict) tab.externalConflict=true;
    else {
      tabSessions.drop(tab.id);
      tab.stale=true;
    }
  }
});
onBeforeUnmount(stopMutations);
const organizationTabs = computed(() => canManageRolePermissions.value
  ? ['user-role-list','user-management','permission-matrix','role-permission-settings'].filter(id =>
      tabs.tabs.value.some(tab => (tab.entryId ?? tab.id) === id))
  : []);
const activeFormTitle = computed(() => tabs.activeTab.value.baseTitle || tabs.activeTab.value.title);
const activeEntryId = computed(() => tabs.activeTab.value.entryId ?? tabs.activeTabId.value);
function workspaceType(entryId:string) {
  if (entryId === "bom-form") return "bom";
  if (entryId === "cash-transfer-form") return "cashTransfer";
  return documentPermissionTypeByTabId(entryId);
}
function newSibling() {
  const tab = tabs.activeTab.value;
  if (!tab.entryId || !tab.documentType) return;
  const entry = typedModuleCatalog.flatMap(m=>m.groups.flatMap(g=>g.entries)).find(e=>e.id===tab.entryId);
  if (entry) void openEntry(entry);
  else void openCreateListRecord({listKey:tab.entryId.replace(/-form$/, "-list")});
}
function openForm(entryId:string,title:string,module:string,billNo?:string,approval?:LeaveApproval) {
  return tabs.openDocumentTab({entryId,title,module,billNo,documentType:workspaceType(entryId)},approval);
}
const lastMold = ref("");
provide("workspaceDirect",openDirect);
provide("lastProductMold",lastMold);
watch(() => JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,session.loginEpoch.value]), scope => {
  lastMold.value = "";
  tabs.resetTabsSilently();
  tabSessions.reset(scope);
}, {immediate:true,flush:"sync"});
// Master record tabs append a record code or timestamp after a colon. Layouts belong to the page.
provide("erp-table-layout-page", computed(() => `${tabs.activeTab.value.kind}:${activeEntryId.value.split(":", 1)[0]}`));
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
  const type = documentTypeByFormTabId(tab.entryId ?? tab.id);
  if (type && tab.lockedObjectId && !tab.lockReadOnly) {
    void releaseDocumentLock(type, tab.lockedObjectId);
  }
  if (masterRecords[tab.id]) {
    masterRecords[tab.id].draftCheckContext = undefined;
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
const materialScrapOverrideInFlight = ref(false);
const materialScrapMutationInFlight = computed(() => Boolean(materialScrapFormRef.value?.operationInFlight));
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
const passwordChangeDialogRef = ref<InstanceType<typeof PasswordChangeDialog> | null>(null);
defineExpose({ passwordChangeDialogRef });
const { shellSession, qualitySignal, active } = defineProps<{
  shellSession: ReturnType<typeof useShellSession>;
  qualitySignal: AbortSignal;
  active: boolean;
}>();
const emit = defineEmits<{ mobile: [page: MobilePage] }>();
function protectDirtyTabsOnRefresh(event: BeforeUnloadEvent) {
  if (!collab.writing.value && !masterDataImportCommitting.value && !tabs.tabs.value.some((tab) => Boolean(tab.dirty))) {
    return;
  }
  event.preventDefault();
  event.returnValue = "";
}
onMounted(() => window.addEventListener("beforeunload", protectDirtyTabsOnRefresh));
onBeforeUnmount(() => window.removeEventListener("beforeunload", protectDirtyTabsOnRefresh));
const activePasswordPolicy = shellSession.activePasswordPolicy;
const accountSets = shellSession.accountSets;
const isAuthenticated = shellSession.isAuthenticated;
const requisitionCache = computed(() => {
  const tab = tabs.activeTab.value;
  const slot = tabSessions.slot(tab.id);
  return { get value() { return String(slot.get("requisition") ?? ""); },
    set value(text:string) { slot.set("requisition",text); },
    settling:(value:boolean)=>{ tab.settling=value; },
    available:()=>isAuthenticated.value && tabs.tabs.value.includes(tab) };
});
function logoutCurrentUser() {
  if (collab.writing.value) return void appFeedback.warn("请等待协同操作完成。");
  if (masterDataImportCommitting.value) return notifyMasterDataImportNavigationBlocked();
  return shellSession.logoutCurrentUser();
}
const handlePasswordChanged = shellSession.handlePasswordChanged;
const keyword = ref("");
const pendingTodosByList = reactive<Record<string, PendingTodoContext>>({});
let pendingTodoRevision = 0;
const activePendingTodo = computed(() => pendingTodosByList[tabs.activeTabId.value] ?? null);
const selectedAccountSetCode = ref(session.accountSetCode.value);
const accountSetSwitching = session.workspaceSwitching;
provide("workspaceSwitching",accountSetSwitching);
const accountSetSwitchMessage = ref("");
const activeModuleName = ref("销售管理");
const modulePanelOpen = ref(false);
const railWidth = ref(0);
provide("workspace-rail-width", railWidth);
const navCollapsed = ref(window.matchMedia("(max-width: 1060px)").matches);
const modulePanel = ref<HTMLElement | null>(null);
const userMenu = ref<HTMLDetailsElement | null>(null);
const workTabs = ref<HTMLElement | null>(null);
const savedProductFilters = ref<ProductFilters>();
const recentIds = ref<string[]>([]);
const recentTabs = computed(() => recentIds.value.flatMap(id => tabs.tabs.value.filter(tab => tab.id === id)));
watch(tabs.activeTabId, id => {
  if (id !== "home" && showInNavigation(activeEntryId.value) && isAuthenticated.value) {
    activeModuleName.value = tabs.activeTab.value.module;
    recentIds.value = [id, ...recentIds.value.filter(other => other !== id)].slice(0, 3);
  }
}, { flush: "post" });
const tabsOverflow = ref(false);
function clipTabClose() {
  const strip = workTabs.value;
  if (!strip) return;
  const { left, right } = strip.getBoundingClientRect();
  strip.querySelectorAll<HTMLElement>(".tab-close").forEach(button => {
    const box = button.getBoundingClientRect();
    // Keep a few title characters beside the close target at the scroll boundary.
    button.classList.toggle("clipped-close", box.left < left + 26 || box.right > right + 1);
  });
}
function scrollTabs(direction: number) {
  const strip = workTabs.value;
  if (strip) strip.scrollBy({ left: direction * Math.max(100, strip.clientWidth * .7), behavior: "smooth" });
}
function revealActiveTab() {
  const strip = workTabs.value;
  tabsOverflow.value = !!strip && strip.scrollWidth > strip.clientWidth + (tabsOverflow.value ? 52 : 0);
  clipTabClose();
  workTabs.value?.querySelector(".work-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
watch([tabs.activeTabId, () => tabs.tabs.value.map(tab => [tab.id, tab.title, tab.dirty])], revealActiveTab, { flush: "post" });
watch(workTabs, (strip, _, cleanup) => {
  if (!strip || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(revealActiveTab);
  observer.observe(strip);
  cleanup(() => observer.disconnect());
});
const suppressNavigationUntil = ref(0);
const formMessage = ref("");
const highlightedSourceBillNo = ref("");
const highlightedSourceLineNo = ref<number | null>(null);
const printTemplates = ref<PrintTemplateConfig[]>([]);
const printTemplateEdited = ref(false);
const printTemplateMessage = ref("");
const printTemplateForm = reactive<PrintTemplateConfig>({ ...defaultPrintTemplateForm });
const printDesigning=ref(false);
const printDesignTitle = computed(() => {
  const form = printTemplateForm;
  const name = form.isBuiltin ? "系统内置标准版" : form.templateName;
  const revision = form.hasDraft ? form.draftRevisionNo : form.publishedRevisionNo;
  const status = form.isBuiltin ? "只读" : form.hasDraft ? "草稿" : "已发布";
  return name + " · " + status + (revision ? " V" + revision : "");
});
watch(printTemplateEdited,dirty=>{
  const tab=tabs.tabs.value.find(t=>t.id==="print-template-settings");
  if(tab) tab.dirty=dirty;
});
watch([session.masterDataSessionKey,session.accountSetId,session.accountSetCode,session.userRoleCode],
  ()=>{printDesigning.value=false;},{flush:"sync"});
watch(()=>tabs.tabs.value.some(tab=>tab.id==="print-template-settings"),open=>{
  if(!open) {
    printDesigning.value=false;
    printTemplateEdited.value=false;
    printRequest?.abort();
    printSaveRequest++;
    printTemplateSaving.value=false;
  }
});
const typedModuleCatalog = moduleCatalog as unknown as ShellModule[];
const typedExcludedModules = excludedModules as unknown as ShellModule[];
const plantPages = new Map<string, import("vue").Component>([
  ["production-routing",RoutingDesk], ["transfer-out",TransitDesk], ["transfer-out-list",TransitDesk],
  ["transfer-in",TransitDesk], ["transfer-in-list",TransitDesk],
  ["in-transit-receive",ReceiveDesk], ["in-transit",TransitDesk], ["relay-kanban",RelayDesk], ["welding-sop",WeldingDesk]
]);
const plantEntries = typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries)).filter(e => plantPages.has(e.id));
const salesPages = new Map<string, import("vue").Component>([
  ["sales-shipment-photos", ShipmentPhotoPage], ["sales-export-docs", ExportDocPage], ["sales-kits", KitDesk], ["sales-catalog", CatalogWorkspace], ["sales-inquiries", InquiryWorkbenchPage], ["sales-prospects", ProspectPoolDrawer]
]);
const salesEntries = typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries)).filter(e => salesPages.has(e.id));
const qualityEntries=typedModuleCatalog.flatMap(m=>m.groups.flatMap(g=>g.entries)).filter(e=>e.id.startsWith("quality-"));
const inspections=inspectionTabs(tabs,()=>qualityAllowed(inspectionEntry) && !accountSetSwitching.value,
  ()=>session.hasPermission(PERMISSIONS.QUALITY_INSPECTION_RECORD),()=>qualityScope.value);
const qualityPublication=ref<{id:string}>();
function switchWorkspace(page:MobilePage="home") {
  if (accountSetSwitching.value) return;
  if (collab.writing.value || masterDataImportCommitting.value || tabs.tabs.value.some(t=>t.dirty || t.pendingWrites || t.settling)) {
    appFeedback.error("请先完成保存或关闭有未保存修改的页签。");
    return;
  }
  closeShellMenus();
  emit("mobile", page);
}
function qualityAllowed(id:string) {
  return isAuthenticated.value && !shellSession.endingSession.value &&
    !!session.accountSetId.value && !!session.authenticatedUsername.value &&
    qualityEntries.some(e=>e.id===id && canOpenEntry(e));
}
const qualityScope=ref(0);
watch(session.permissionCodes,()=>inspections.reconcile(session.hasPermission(PERMISSIONS.QUALITY_INSPECTION_VIEW)),{deep:true,flush:"sync"});
watch(() => qualitySignal, () => {
  inspections.removing.value="";
  for(const tab of inspections.reports.value){tab.dirty=false;tab.pendingWrites=0;}
  qualityPublication.value=undefined;
  qualityScope.value++;
  for(const e of qualityEntries){ const tab=partnerTab(e.id); if(tab)tab.dirty=false; }
},{flush:"sync"});
watch(session.permissionCodes,()=>{
  for (const e of plantEntries) {
    const tab=partnerTab(e.id);
    if (!tab || canOpenEntry(e)) continue;
    tab.dirty=false;
    tab.pendingWrites=0;
    if (e.id==="production-routing") routingTarget.value=undefined;
    tabs.closeNow(e.id);
  }
  if (!session.hasPermission(PERMISSIONS.SYSTEM_BUSINESS_PARAMS_READ) && partnerTab("business-params")) tabs.closeNow("business-params");
  for(const e of [...qualityEntries,...salesEntries]){
    const tab=partnerTab(e.id);
    if(tab && !canOpenEntry(e)){tab.dirty=false;tabs.closeNow(e.id);}
  }
},{deep:true});
const visibleModules = computed(()=>[...typedModuleCatalog, ...typedExcludedModules].filter(m=>
  m.name!=="质量管理" || qualityEntries.some(e=>qualityAllowed(e.id))));
const activeModule = computed(() => visibleModules.value.find((module) => module.name === activeModuleName.value) ?? typedModuleCatalog[0]);
const partnerEntries = computed(() => typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries))
  .filter(e => ["customer-material-price", "supplier-material-price"].includes(e.id)));
const partnerTab = (id: string) => tabs.tabs.value.find(tab => tab.id === id);
const partnerManage = (id: string) => session.hasPermission(id === "customer-material-price"
  ? PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_MANAGE : PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE);
function markPartnerBusy(id:string,value:boolean) {
  const tab=partnerTab(id);
  if(tab)tab.pendingWrites=Number(value);
}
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
  for (const entry of [...partnerEntries.value, ...salesEntries]) {
    if (partnerTab(entry.id) && !canOpenEntry(entry)) tabs.closeNow(entry.id);
  }
});
const steelCostingTab = computed(() => tabs.tabs.value.find(tab => tab.id === "steel-costing"));
const steelCostingAllowed = computed(() => session.hasPermission(PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_READ) || session.hasPermission(PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE));
const shipmentPhotoScope = computed(() => JSON.stringify([session.accountSetId.value, session.masterDataSessionKey.value,
  ...[PERMISSIONS.SALES_SHIPMENT_PHOTO_VIEW,PERMISSIONS.SALES_SHIPMENT_PHOTO_CAPTURE,PERMISSIONS.SALES_SHIPMENT_PHOTO_REVIEW].map(code => session.hasPermission(code))]));
function markShipmentPhotoWriting(busy: boolean) {
  const tab = partnerTab("sales-shipment-photos");
  if (tab) tab.pendingWrites = busy ? 1 : 0;
}
const exportDocScope = computed(() => JSON.stringify([session.accountSetId.value, session.masterDataSessionKey.value,
  ...[PERMISSIONS.SALES_EXPORT_DOC_VIEW,PERMISSIONS.SALES_EXPORT_DOC_MANAGE,PERMISSIONS.SALES_EXPORT_DOC_EXPORT].map(code => session.hasPermission(code))]));
function markExportDocWriting(busy: boolean) {
  const tab = partnerTab("sales-export-docs");
  if (tab) tab.pendingWrites = busy ? 1 : 0;
}
const kitScope = computed(() => JSON.stringify([session.accountSetId.value, session.masterDataSessionKey.value,
  ...[PERMISSIONS.SALES_KIT_MANAGE,PERMISSIONS.SALES_KIT_PACK,PERMISSIONS.MASTER_DATA_MANAGE,PERMISSIONS.MASTER_PRODUCT_WRITE].map(code => session.hasPermission(code))]));
function markKitWriting(busy: boolean) {
  const tab = partnerTab("sales-kits");
  if (tab) tab.pendingWrites = busy ? 1 : 0;
}
const routingKey = computed(() => JSON.stringify([session.accountSetId.value, session.masterDataSessionKey.value,
  session.hasPermission(PERMISSIONS.PRODUCTION_ROUTING_READ),session.hasPermission(PERMISSIONS.PRODUCTION_ROUTING_WRITE)]));
function markRoutingWrite(busy: boolean) {
  const tab = partnerTab("production-routing");
  if (tab) tab.pendingWrites = Number(busy);
}
const weldingKey = computed(() => weldingIdentity(session));
function markWeldingWrite(busy: boolean) {
  const tab = partnerTab("welding-sop");
  if (tab) tab.pendingWrites = busy ? 1 : 0;
}
const steelCostingKey = computed(() => JSON.stringify([session.accountSetId.value, session.masterDataSessionKey.value, session.permissionCodes.value]));
function markSteelCostingDirty(value: boolean) {
  if (steelCostingTab.value) steelCostingTab.value.dirty = value;
}
watch(steelCostingKey, () => markSteelCostingDirty(false), { flush: "sync" });
watch(steelCostingAllowed, allowed => {
  if (!allowed && steelCostingTab.value) {
    markSteelCostingDirty(false);
    tabs.closeNow("steel-costing");
  }
}, { flush: "sync" });
const fitmentAllowed = computed(() => session.hasPermission(fitmentPermissions.read) || session.hasPermission(fitmentPermissions.manage));
function markRecordCostDirty(recordId: string, value: boolean) {
  const tab = tabs.tabs.value.find(item => item.id === recordId);
  if (!tab || (!value && !tab.discardOnLeave)) return;
  tab.discardOnLeave = value ? "放弃未保存的物料分区修改？" : undefined;
  tab.dirty = value;
}
const catalogScope = computed(() => {
  const permissions = [
    PERMISSIONS.MASTER_PRODUCT_WRITE, fitmentPermissions.manage, fitmentPermissions.read,
    PERMISSIONS.SALES_CATALOG_MANAGE, PERMISSIONS.SALES_CATALOG_READ, PERMISSIONS.SALES_CATALOG_PRICE_MANAGE, PERMISSIONS.SALES_CATALOG_PRICE_READ
  ].filter(code => session.hasPermission(code));
  return JSON.stringify([session.accountSetId.value, session.authenticatedUsername.value, permissions]);
});
const fitmentRequest = ref(0);
function markTokenWriting(value: boolean) {
  const tab = partnerTab("api-tokens");
  if (tab) tab.pendingWrites = Number(value);
}
function markTemplateWriting(value: boolean) {
  const tab = partnerTab("export-template-settings");
  if (tab) tab.pendingWrites = Number(value);
}
function markCatalogWriting(value: boolean) {
  const tab = partnerTab("sales-catalog");
  if (tab) tab.pendingWrites = Number(value);
}
watch(catalogScope, () => {
  fitmentRequest.value = 0;
  markPartnerDirty("sales-catalog", false);
  markCatalogWriting(false);
});
function openFitmentBookmark() {
  if (!isAuthenticated.value || !session.accountSetId.value || accountSetSwitching.value) return;
  const url = new URL(window.location.href);
  if (!fitmentBookmark(url) || !canOpenEntry(fitmentShortcut)) return;
  void openEntry(fitmentShortcut);
  if (tabs.activeTabId.value !== "sales-catalog") return;
  if (url.pathname === "/product-fitment") url.pathname = "/";
  if (url.searchParams.get("entry") === "product-fitment") url.searchParams.delete("entry");
  url.hash = "sales-catalog/fitment";
  history.replaceState(history.state, "", url);
}
watch([isAuthenticated, session.accountSetId, accountSetSwitching], openFitmentBookmark, { flush: "post" });
onMounted(() => { window.addEventListener("hashchange", openFitmentBookmark); openFitmentBookmark(); });
onBeforeUnmount(() => window.removeEventListener("hashchange", openFitmentBookmark));
watch(activeEntryId, id => {
  if (id !== "product-fitment") return;
  tabs.closeNow(tabs.activeTabId.value);
  if (!canOpenEntry(fitmentShortcut)) { tabs.activeTabId.value = "home"; return; }
  void openEntry(fitmentShortcut);
});
const importRevisions = ref<Record<string,number>>({});
function refreshImportedList(key:string) {
  importRevisions.value[key] = (importRevisions.value[key] ?? 0) + 1;
}
const importAccess = computed(() => [session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE), session.hasPermission(fitmentPermissions.manage),
  partnerManage("customer-material-price"), partnerManage("supplier-material-price"), session.hasPermission(PERMISSIONS.MASTER_PRODUCT_WRITE)]);
const importScope = computed(() => JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value, importAccess.value]));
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
const apiTokensEntry: ShellEntry = { id: "api-tokens", label: "开放接口（API 密钥）", module: "系统设置", mode: "shell" };
const showApiTokens = computed(() => activeModule.value.name === apiTokensEntry.module && session.isPlatformAdmin.value);
watch(session.isPlatformAdmin, allowed => {
  if (!allowed && partnerTab(apiTokensEntry.id)) tabs.closeNow(apiTokensEntry.id);
});
const activeEntryGroups = computed(() => activeModule.value.groups
  .map((group) => ({ ...group, entries: group.entries.filter(canShowEntry) }))
  .filter((group) => group.entries.length > 0));
const homeSearchGroups = computed(() => {
  if (!isAuthenticated.value || !session.masterDataSessionKey.value || accountSetSwitching.value) return [];
  const groups = searchHomeNavigation(typedModuleCatalog, keyword.value, canShowEntry);
  const query = keyword.value.trim();
  if (query && "首页工作台".includes(query)) {
    groups.unshift({ module: "工作台", entries: [{ id: "home", label: "首页工作台", module: "工作台", mode: "home" }] });
  }
  return groups;
});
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
  session.userRoleCode.value, session.platformRoleCode.value, session.permissionCodes.value,
  session.isPlatformAdmin.value, accountSetSwitching.value
]));

const recentPages = ref<Recent[]>([]);
const { preferences: workbenchPrefs, summary, saving, layoutError, summaryError, layout, toggle, reorder, refresh: refreshWorkbench } =
  useWorkbench(
    () => active && isAuthenticated.value && session.masterDataSessionKey.value && !accountSetSwitching.value &&
      session.accountSetId.value ? homeSessionContext.value : "",
    () => session.accountSetId.value,
    () => tabs.activeTabId.value === "home"
  );
watch(homeSessionContext, () => {
  keyword.value = "";
  recentIds.value = [];
  recentPages.value = [];
  savedProductFilters.value = undefined;
  for (const listKey of Object.keys(pendingTodosByList)) delete pendingTodosByList[listKey];
}, { flush: "sync" });
watch(session.masterDataSessionKey, closeShellMenus);
watch(session.masterDataSessionKey, clearDocumentSessionState, { flush: "sync" });
tabs.onBeforeClose((tab) => {
  if (tab.id === "sales-catalog") fitmentRequest.value = 0;
  if (tab.id === "product-master-list") savedProductFilters.value = undefined;
  delete pendingTodosByList[tab.id];
});
const homeQuickGroups = computed(() => typedModuleCatalog.flatMap(module =>
  module.groups.flatMap(group => group.entries.filter(canShowEntry))));
watch([tabs.activeTabId, () => tabs.activeTab.value.billNo, () => tabs.activeTab.value.loadingDetail], () => {
  const tab = tabs.activeTab.value;
  if (!active || !isAuthenticated.value || accountSetSwitching.value || tab.loadFailed || tab.loadingDetail || tab.externallyDeleted) return;
  const entry = homeQuickGroups.value.find(e => e.id === deliveryCatalogEntryId(tab.entryId ?? tab.id));
  if (!entry) return;
  if(tab.entryId===inspectionEntry && tab.kind!=="list")return;
  const type = tab.documentType === "outsourcingIn" ? "outsourcingReceipt" : tab.documentType;
  const billNo = type && type !== "bom" ? tab.billNo : undefined;
  recentPages.value = remember(recentPages.value, {
    id: tab.id, entryId: entry.id, list: tab.kind === "list", title: tab.baseTitle || entry.label, type, billNo
  });
}, { flush: "post" });

function openWorkbenchEntry(id: string, pending = false) {
  const entry = homeQuickGroups.value.find(item => item.id === id);
  if (!entry || accountSetSwitching.value) return;
  if (pending) {
    const todo = authorizedHomePendingTodos.value.find(item => item.entryId === id);
    if (todo) openHomePendingTodo(todo);
  } else void openEntry(entry);
}
function openWorkbenchDocument(type: string, billNo: string) {
  void openDirect({ kind: "document", documentType: type, billNo, code: billNo, displayName: billNo });
}
function resumePage(item: Recent) {
  const entry = homeQuickGroups.value.find(e => e.id === item.entryId);
  if (!entry || accountSetSwitching.value) return;
  if (tabs.tabs.value.some(tab => tab.id === item.id)) selectWorkTab(item.id);
  else if (item.type && item.billNo) openWorkbenchDocument(item.type, item.billNo);
  else if (item.list) openQueryEntry(entry);
  else void openEntry(entry);
}
const pageSubtitle = computed(() => {
  if (tabs.activeTab.value.kind === "report") {
    return "查询条件、结果表、列设置和打印/引出入口在统一工作区内承载。";
  }
  if (tabs.activeTab.value.kind === "form") {
    return "单头字段、分录表格、保存/审核动作和未保存状态使用同一外壳。";
  }
  return "列表工具栏、批量动作、选中态、锁定态和分页预留在同一范式内。";
});
const enabledPrintRoles = ref<PrintRoleOption[] | null>(null);
const printRoleOptions = computed(() => enabledPrintRoles.value && roleChoices(enabledPrintRoles.value));
const inactivePrintRole = computed(() => !!printTemplateForm.roleCode &&
  !printRoleOptions.value?.some(r => r.code === printTemplateForm.roleCode));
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
const designer = ref<InstanceType<typeof PrintTemplateDesigner>>();
const printCapabilities = ref<PrintCapability[]>([]);
const printCapability = computed(() => printCapabilities.value.find(c => c.documentType===printTemplateForm.documentType));
const printReadCode = computed(() => Object.values(DOCUMENT_PERMISSION_MAP)
  .find(row => row.group === printCapability.value?.permissionPrefix)?.read);
const canReadPrint = computed(() => !!printReadCode.value && session.hasPermission(printReadCode.value));
const canManagePrintTemplates = computed(() => session.hasPermission(PERMISSIONS.SYSTEM_PRINT_TEMPLATE_MANAGE));
let printLoadEpoch = 0;
let printSaveRequest = 0;
const printTemplateSaving = ref(false);
const printReason = computed(() => canManagePrintTemplates.value ? undefined : permissionReason(PERMISSIONS.SYSTEM_PRINT_TEMPLATE_MANAGE));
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
  if (!canManagePrintTemplates.value) tabs.closeNow("export-template-settings");
  printSaveRequest++;
  printTemplateSaving.value = false;
  printCapabilities.value = [];
  printTypes.value = printTemplateDocumentTypes;
  enabledPrintRoles.value = null;
  printTemplates.value = [];
  printTemplateEdited.value = false;
  printTemplateMessage.value = "";
  for (const key of ["version","isBuiltin","hasDraft","publishedRevisionNo","draftRevisionNo","editLayout"] as const) delete printTemplateForm[key];
  Object.assign(printTemplateForm, defaultPrintTemplateForm);
}, { flush: "sync" });
// Returning from role maintenance must refresh names without reloading a dirty layout.
watch(() => [activeEntryId.value, canManagePrintTemplates.value, accountSetSwitching.value,
  session.masterDataSessionKey.value, session.accountSetId.value, session.accountSetCode.value, session.userRoleCode.value],
(_, __, onCleanup) => {
  enabledPrintRoles.value = null;
  if (activeEntryId.value !== "print-template-settings" || !canManagePrintTemplates.value || accountSetSwitching.value) return;
  let pending: AbortController | undefined;
  let latestSeq = 0;
  async function refreshRoles() {
    const seq = ++latestSeq;
    const account = session.accountSetId.value;
    const accountCode = session.accountSetCode.value;
    const role = session.userRoleCode.value;
    const sessionKey = session.masterDataSessionKey.value;
    pending?.abort();
    pending = new AbortController();
    const { signal } = pending;
    const options = await fetchPrintTemplateRoleOptions(signal, account);
    if (!signal.aborted && seq === latestSeq && activeEntryId.value === "print-template-settings"
        && canManagePrintTemplates.value && !accountSetSwitching.value
        && account === session.accountSetId.value && accountCode === session.accountSetCode.value
        && role === session.userRoleCode.value && sessionKey === session.masterDataSessionKey.value) {
      enabledPrintRoles.value = options;
    }
  }
  void refreshRoles();
  window.addEventListener("focus", refreshRoles);
  // Renames made in another session are also picked up while this tab stays active.
  const timer = window.setInterval(() => {
    if (!document.hidden) void refreshRoles();
  }, 60000);
  onCleanup(() => {
    latestSeq++;
    pending?.abort();
    window.clearInterval(timer);
    window.removeEventListener("focus", refreshRoles);
  });
}, { immediate: true, flush: "sync" });
const canManageRolePermissions = canPlatform(PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE);
const canSetOverrides = computed(() => maySetOverrides(session));
const canManageSecuritySettings = canPlatform(PERMISSIONS.SYSTEM_SECURITY_MANAGE);
const canManageNotificationProviderSettings = canPlatform(PERMISSIONS.SYSTEM_NOTIFICATION_PROVIDER_MANAGE);
const canManageNumberingRules = computed(() => session.hasPermission(PERMISSIONS.SYSTEM_NUMBERING_RULE_MANAGE));
const isAdminUser = computed(() => session.hasPermission(PERMISSIONS.SYSTEM_ACCOUNT_SET_MANAGE));
const currentAccountSet = computed(() => accountSets.value.find((accountSet) => accountSet.code === session.accountSetCode.value) ?? null);
const accountBadge = computed(() => accountSets.value.length > 1
  ? currentAccountSet.value?.name || session.tenantName.value || session.accountSetCode.value : "");
const shortAccount = computed(() => {
  const prefix = Array.from(accountBadge.value).slice(0, 8).join("");
  const ambiguous = accountSets.value.some(a => a.code !== session.accountSetCode.value && a.name.startsWith(prefix));
  return ambiguous ? session.accountSetCode.value : prefix;
});
let documentPermissionRevision = 0;
let documentAppUnmounted = false;
const tabDetailRead=readScope();
watch(tabs.activeTabId, () => tabDetailRead.cancel(), { flush:"sync" });
const documentOpenSerials = new Map<string, number>();
const documentAcquireSerials = new Map<string, number>();
watch(() => JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value, [...new Set(session.permissionCodes.value)].sort()]), () => {
  tabDetailRead.cancel();
  documentPermissionRevision += 1;
}, { flush: "sync" });
watch(() => [...new Set(session.permissionCodes.value)].sort().join("|"), (now, before) => {
  if (!before || now===before) return;
  const allowed = new Set(session.permissionCodes.value);
  const lost = before.split("|").filter(code=>!allowed.has(code));
  if (!lost.length) return;
  if(lost.includes(PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE))
    for(const tab of [...tabs.tabs.value]) if(isOrganization(tab.id)) tabs.closeNow(tab.id);
  if (!allowed.has(PERMISSIONS.SALES_ORDER_READ)) {
    for (const tab of tabs.tabs.value.filter(t=>t.documentType==="productionPlan")) {
      const slot=tabSessions.slot(tab.id);
      const saved=slot.get("form");
      if (typeof saved==="string") {
        const state=JSON.parse(saved);
        for (const line of state.entryLines) {
          for (const field of ["sourceSalesOrderId","sourceSalesOrderLineId","sourceSalesOrderNo","sourceLine","allocatableQty"]) delete line[field];
        }
        slot.set("form",JSON.stringify(state));
      }
    }
  }
  for (const tab of [...tabs.tabs.value]) {
    const record = masterRecords[tab.id];
    const key = record?.listKey ?? tab.id;
    if (masterDataDefinitions[key]) {
      const read = key === "product-master-list" ? allowed.has(PERMISSIONS.MASTER_PRODUCT_READ)
        : allowed.has(PERMISSIONS.MASTER_DATA_MANAGE) || (key === "employee-master-list" && allowed.has(PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE));
      if (!read || (record && !record.originalCode && !canMaintainMasterRecord(record))) {
        tab.dirty = false;
        tab.discardOnLeave = undefined;
        tabs.closeNow(tab.id);
        delete masterRecords[tab.id];
      } else if (record && !canMaintainMasterRecord(record)) {
        record.form = { ...record.originalForm };
        record.attachmentDirtyGroups = [];
        record.editing = false;
        record.readOnly = true;
        record.error = "";
        record.draftCheckContext = undefined;
        tab.dirty = false;
        tab.discardOnLeave = undefined;
        updateMasterTabTitle(record.id, record.title);
      }
      continue;
    }
    if(tab.entryId===inspectionEntry)continue;
    const type = tab.documentType || documentPermissionTypeByTabId(tab.id);
    const restricted = type === "bom" || tab.id === "bom-list" ? !allowed.has(PERMISSIONS.MASTER_DATA_MANAGE)
      : type === "cashTransfer" ? !allowed.has(PERMISSIONS.FINANCE_CASH_TRANSFER_AUDIT)
      : type && !hasDocumentPermission(session.hasPermission,type,"read");
    const sensitive = lost.some(code=> (code===PERMISSIONS.INVENTORY_STOCK_VIEW && ["inventory-query-list","stock-alert-list"].includes(tab.id))
      || (/supplierMaterialPrice/.test(code) && /^purchase/.test(type))
      || (/customerMaterialPrice/.test(code) && /^(sales|delivery)/.test(type))
      || (/cost/i.test(code) && /^(purchase|sales|delivery)/.test(type)));
    if (restricted || (sensitive && (tab.documentType || tab.kind==="list" || tab.kind==="report"))) tabs.closeNow(tab.id);
  }
}, {flush:"sync"});
onBeforeUnmount(() => { tabDetailRead.cancel(); documentAppUnmounted = true; documentPermissionRevision += 1; });
function documentPermissionTypeByTabId(tabId: string): string {
  const existing = documentTypeByFormTabId(tabId) || documentTypeByListTabId(tabId);
  if (existing) return existing;
  const special: Record<string, string> = {
    "kit-analysis-list":"productionTask", "task-track-report":"productionTask",
    "purchase-summary-report":"purchaseOrder", "purchase-order-tracking":"purchaseOrder",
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
function isOrganization(id:string){return ["user-role-list","user-management","permission-matrix","role-permission-settings"].includes(id);}
function orgDirty(id:string,dirty:boolean){
  const tab=tabs.tabs.value.find(t=>t.id===id);
  if(tab)tab.dirty=dirty;
}
const activeCatalogEntry = computed(() => typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries))
  .find(e => e.id === activeEntryId.value));
const activeReadCode = computed(() => documentRights(documentPermissionTypeByTabId(activeEntryId.value))?.read
  ?? activeCatalogEntry.value?.permission ?? activeCatalogEntry.value?.permissions?.[0]);
// These pages live outside DocumentTabHost so their inactive tabs retain local drafts.
const detachedPageDenied = computed(() => {
  const id = activeEntryId.value;
  if (id === "api-tokens") return !session.isPlatformAdmin.value;
  if (id === masterDataImportTabId) return !importAccess.value.some(Boolean);
  if (id === "steel-costing") return !steelCostingAllowed.value;
  if (id === "business-params" || id === "export-template-settings" || salesPages.has(id)
      || plantPages.has(id) || partnerEntries.value.some(entry => entry.id === id)
      || qualityEntries.some(entry => entry.id === id)) {
    return !!activeCatalogEntry.value && !canOpenEntry(activeCatalogEntry.value);
  }
  return false;
});
const activeDocumentReadAllowed = computed(() => {
  if(isOrganization(activeEntryId.value) && !canManageRolePermissions.value)return false;
  const id = activeEntryId.value;
  if (activeCatalogEntry.value && !hasEntryPermission(activeCatalogEntry.value, session.hasPermission)) return false;
  if (id === "bom-query") return typedModuleCatalog.some(m => m.groups.some(g => g.entries.some(e => e.id === id && canOpenEntry(e))));
  if (["bom-form", "bom-list"].includes(id) && !session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE)) return false;
  const delivery = deliveryPolicyForEntry(id);
  if (delivery && !delivery.accessible) return false;
  const reportTypes: Record<string, string> = {
    "purchase-order-tracking": "purchaseOrder", "purchase-summary-report": "purchaseOrder", "kit-analysis-list": "productionTask", "task-track-report": "productionTask"
  };
  const type = documentPermissionTypeByTabId(activeEntryId.value) || reportTypes[activeEntryId.value];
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
  && session.hasPermission(PERMISSIONS.DOCUMENT_LOCK_OVERRIDE)
  && hasDocumentPermission(session.hasPermission, documentTypeByFormTabId(activeEntryId.value), "lock"));
const materialScrapConcurrentOperationInFlight = computed(() => (
  accountSetSwitching.value
  || materialScrapMutationInFlight.value
  || materialScrapPushInFlight.value
  || materialScrapOverrideInFlight.value
));
const materialScrapFormLocked = computed(() => activeLockReadOnly.value || materialScrapConcurrentOperationInFlight.value);
const materialScrapFormLockMessage = computed(() => {
  if (accountSetSwitching.value) return "正在切换账套，材料报废单暂不可操作。";
  if (materialScrapMutationInFlight.value) return "材料报废单操作正在处理中，请等待最终结果。";
  if (materialScrapPushInFlight.value) return "正在下推生成材料报废单，请等待最终结果。";
  if (materialScrapOverrideInFlight.value) return "正在取得材料报废单编辑锁，请等待最终结果。";
  return activeLockMessage.value;
});
const materialScrapCanOverrideLock = computed(() => (
  activeLockReadOnly.value
  && activeLockCanOverride.value
  && !materialScrapConcurrentOperationInFlight.value
));
const isSalesOrderForm = computed(() => activeEntryId.value === "sales-order-form");
const isSalesQuoteForm = computed(() => activeEntryId.value === salesQuoteTabId);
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
  const menu = userMenu.value;
  if (menu?.open && !menu.contains(target)) menu.open = false;
}
function closeShellMenus() {
  closeNavigation();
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
  activeModuleName.value = name;
  modulePanelOpen.value = true;
}
const directList = ref<{ locateProduct(code:string): void }>();
async function openDirect(hit: SearchHit) {
  if (!isAuthenticated.value || accountSetSwitching.value || !session.masterDataSessionKey.value) return;
  const scope = session.masterDataSessionKey.value;
  const account = session.accountSetId.value;
  keyword.value = "";
  const type = hit.documentType || "";
  const billNo = hit.billNo || "";
  if (hit.kind === "document" && !billNo) return;
  if (hit.kind === "document" && isRoutableDocument(type)) return openDocumentFromModule({type,billNo});
  const special: Record<string,string> = {
    productionTask:"production-task-form-list", productionPlan:"production-plan-list",
    purchaseRequisition:"purchase-requisition-list", outsourcingWorkOrder:"outsourcing-work-order-list",
    outsourcingReceipt:"outsourcing-receipt-list", outsourcingIssue:"outsourcing-issue-list",
    outsourcingReturn:"outsourcing-return-list", outsourcingScrap:"outsourcing-scrap-list"
  };
  if (hit.kind === "document" && Object.hasOwn(special,type))
    return openCreateListRecord({listKey:special[type],row:{billNo}});
  const id = hit.kind !== "document" ? "product-master-list" : type === "cashTransfer" ? cashTransferTabId
    : type === "outsourcingMaterialReturn" ? "outsourcing-material-return-list" : type === "outsourcingPoolScrap" ? "outsourcing-vendor-pool" : "";
  const entry = typedModuleCatalog.flatMap(m=>m.groups.flatMap(g=>g.entries)).find(e=>e.id===id);
  if (!entry || !canOpenEntry(entry) || (hit.kind==="oe" && !fitmentAllowed.value)) return;
  if (id === cashTransferTabId) {
    const guard = !!tabs.activeTab.value?.discardOnLeave;
    const approval = guard ? await tabs.confirmLeave(tabs.documentTarget(id,workspaceType(id),billNo)) : undefined;
    if (guard && (!approval || !canOpenEntry(entry))) return;
    const opened = openForm(id,entry.label,entry.module,billNo,approval);
    if (opened && (opened.created || opened.tab.loadFailed)) await refreshTab(opened.tab);
    return;
  }
  if (hit.kind === "document") return openVendorReturn(entry, billNo, type === "outsourcingPoolScrap");
  await openEntry(entry);
  await nextTick();
  if (scope !== session.masterDataSessionKey.value || account !== session.accountSetId.value || tabs.activeTabId.value !== id) return;
  directList.value?.locateProduct(hit.code);
}

function openHomeSearchEntry(entry: ShellEntry) {
  if (!isAuthenticated.value || !session.masterDataSessionKey.value || accountSetSwitching.value) return;
  if (entry.id === "home") {
    keyword.value = "";
    tabs.activeTabId.value = "home";
    return;
  }
  if (!isImplementedHomeEntry(entry) || !canOpenEntry(entry)) return;
  keyword.value = "";
  void openEntry(entry);
}

function openHomePendingTodo(todo: HomePendingTodoDefinition) {
  if (accountSetSwitching.value) return;
  const authorized = authorizedHomePendingTodos.value.find((item) => item.listKey === todo.listKey);
  if (!authorized) return;
  void openEntry({ ...authorized.entry, id: authorized.listKey, mode: "list", dirty: false }, null, {
    label: authorized.label,
    revision: ++pendingTodoRevision
  });
}

type PrintShortcut = { type: string; code: string; design: boolean };
provide("openPrintSettings", (target: PrintShortcut) => {
  const entry = typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries))
    .find(e => e.id === "print-template-settings");
  if (!entry || printBusy.value || !canOpenEntry(entry)) return "当前不可管理打印模板";
  if (printTemplateEdited.value) return "请先保存或放弃设计器中未保存的修改";
  void openEntry(entry, null, null, target);
  return activeEntryId.value === entry.id ? "" : "未能切换页签，请检查已打开页签数";
});

async function openEntry(entry: ShellEntry, stockAlertProduct: StockAlertProductContext | null = null, pendingTodo: PendingTodoContext | null = null, printTarget?: PrintShortcut) {
  if (!canOpenEntry(entry)) {
    return;
  }
  const legacyFitment = entry.id === "product-fitment";
  if (legacyFitment) {
    const catalog = salesEntries.find(item => item.id === "sales-catalog");
    if (!catalog || !canOpenEntry(catalog)) return;
    entry = catalog;
  }
  if(entry.id==="quality-daily") {
    const owner=qualityScope.value;
    await inspections.open();
    if (owner!==qualityScope.value || !qualityAllowed(inspectionEntry) || activeEntryId.value!==inspectionEntry) return;
    activeModuleName.value=entry.module;
    closeNavigation();
    return;
  }
  if (entry.id==="production-task-form" && entry.mode==="form" && session.hasPermission(PERMISSIONS.PRODUCTION_TASK_CREATE)) {
    modulePanelOpen.value=false;
    await openCreateListRecord({listKey:"production-task-form-list"});
    return;
  }
  const documentType = documentPermissionTypeByTabId(entry.id);
  const documentReadOnlyEntry = entry.mode === "form" && documentType && !hasDocumentPermission(session.hasPermission, documentType, "create");
  const effectiveEntry = documentReadOnlyEntry ? { ...entry, mode: "list" as WorkTabKind, dirty: false } : entry;
  const isQuery = effectiveEntry.mode === "list" || effectiveEntry.mode === "report";
  const id = effectiveEntry.mode === "list" && effectiveEntry.id !== "purchase-order-tracking" && !effectiveEntry.id.endsWith("-list") && !effectiveEntry.id.endsWith("-report") ? `${effectiveEntry.id}-list` : effectiveEntry.id;
  const isForm = effectiveEntry.mode==="form" && workspaceType(id);
  const guard = !!tabs.activeTab.value?.discardOnLeave;
  const approval = guard ? await tabs.confirmLeave(isForm ? tabs.documentTarget(id,isForm) : id) : undefined;
  if (guard && (!approval || !canOpenEntry(entry))) return;
  if (entry.id === stockAlertListEntry.id) {
    stockAlertProductContext.value = stockAlertProduct;
  }
  activeModuleName.value = effectiveEntry.module;
  const previousPendingTodo = pendingTodosByList[id];
  if (effectiveEntry.mode === "list") {
    if (pendingTodo) pendingTodosByList[id] = pendingTodo;
    else delete pendingTodosByList[id];
  }
  const opened = isForm
    ? openForm(id,effectiveEntry.label,effectiveEntry.module,undefined,approval)?.created
    : tabs.openTab({
    id,
    title: isQuery && !effectiveEntry.label.includes("表") && !effectiveEntry.label.includes("查询") ? `${effectiveEntry.label}列表` : effectiveEntry.label,
    module: effectiveEntry.module,
    kind: effectiveEntry.mode,
    dirty: effectiveEntry.mode === "form" ? effectiveEntry.dirty : false
  },undefined,approval);
  if (opened && legacyFitment) fitmentRequest.value++;
  if (!opened && effectiveEntry.mode === "list") {
    if (previousPendingTodo) pendingTodosByList[id] = previousPendingTodo;
    else delete pendingTodosByList[id];
  }
  if (opened && effectiveEntry.mode === "form") {
    const owner=tabs.activeTabId.value;
    void nextTick().then(() => { if (tabs.activeTabId.value===owner) startNewModuleDocument(effectiveEntry.id); });
  }
  if (opened && effectiveEntry.id === "print-template-settings" && !printTemplateEdited.value) {
    void loadPrintTemplates(printTarget);
  }
  modulePanelOpen.value = false;
  suppressNavigationUntil.value = Date.now() + 250;
}

async function openHelpTab(tab: WorkTab) {
  const guard = !!tabs.activeTab.value?.discardOnLeave;
  const approval = guard ? await tabs.confirmLeave(tab.id) : undefined;
  if (!guard || approval) tabs.openTab(tab,undefined,approval);
}
function selectWorkTab(id:string) {
  tabs.activeTabId.value=id;
}

function openActiveProductStockAlert() {
  const record = activeMasterRecord.value;
  if (!record || record.type !== "product" || !record.originalCode || record.statusUpdating || record.saving || record.attachmentBusy
    || !session.hasPermission(PERMISSIONS.INVENTORY_STOCK_VIEW)) return;
  void openEntry(stockAlertListEntry, {
    productCode: record.originalCode,
    productName: record.originalForm.name || record.form.name
  });
}

function showDocumentList(id: string) {
  const entry = typedModuleCatalog.flatMap(m=>m.groups.flatMap(g=>g.entries)).find(item=>item.id===id);
  if (entry) openQueryEntry(entry);
}

async function openQueryEntry(entry: ShellEntry) {
  if(entry.id==="quality-daily") {
    const owner=qualityScope.value;
    if (!await inspections.list() || owner!==qualityScope.value || !qualityAllowed(inspectionEntry)) return;
    activeModuleName.value=entry.module;
    closeNavigation();
    return;
  }
  openEntry(entry.mode === "report" ? entry : { ...entry, mode: "list" });
}

const poolRef = ref<InstanceType<typeof VendorPool> | null>(null);
const pendingVendorReturn = ref<{ entry: ShellEntry; billNo: string; scrap: boolean }>();
const pendingPrintHistory = ref(false);
const printDesignerKey = computed(() => JSON.stringify([
  printTemplateForm.documentType, printTemplateForm.templateCode, printTemplateForm.version, printTemplateForm.hasDraft
]));

// Cancel synchronously, including a switch away and back within one render.
watch([() => active, isAuthenticated, shellSession.endingSession, session.loginEpoch, session.masterDataSessionKey,
  session.accountSetId, session.accountSetCode, accountSetSwitching, tabs.activeTabId], () => {
  pendingVendorReturn.value = undefined;
  pendingPrintHistory.value = false;
}, { flush: "sync" });
watch([printDesigning, printDesignerKey, printTemplatesReady, canManagePrintTemplates], () => {
  pendingPrintHistory.value = false;
}, { flush: "sync" });

function workspaceReady() {
  return active && isAuthenticated.value && !shellSession.endingSession.value &&
    !!session.masterDataSessionKey.value && !accountSetSwitching.value;
}
function openVendorReturn(entry: ShellEntry, billNo: string, scrap = false) {
  // Preserve synchronous registration for normal navigation and wait for
  // explicit discard when switching away from a dirty material card.
  const guarded = !!tabs.activeTab.value?.discardOnLeave;
  const register = () => {
    if (workspaceReady() && tabs.activeTabId.value === entry.id)
      pendingVendorReturn.value = { entry, billNo, scrap };
  };
  const opening = openEntry(entry);
  if (guarded) return opening.then(register);
  register();
  return opening;
}
watch([poolRef, pendingVendorReturn], async ([instance, pending]) => {
  if (!instance || !pending) return;
  pendingVendorReturn.value = undefined;
  if (workspaceReady() && tabs.activeTabId.value === pending.entry.id && canOpenEntry(pending.entry))
    await instance.openReturn(pending.billNo, pending.scrap);
}, { flush: "post" });
watch([designer, pendingPrintHistory], ([instance, pending]) => {
  if (!instance || !pending) return;
  pendingPrintHistory.value = false;
  if (workspaceReady() && activeEntryId.value === "print-template-settings" && printDesigning.value &&
      printTemplatesReady.value && canManagePrintTemplates.value) instance.openHistory();
}, { flush: "post" });

async function openReportSourceDocument(payload: ReportSourceOpenRequest) {
  if (!payload.type || !payload.billNo) {
    return;
  }
  if (payload.type==="outsourcingReceipt") {

      await openCreateListRecord({listKey:"outsourcing-receipt-list",row:{billNo:payload.billNo}});
    return;
  }
  if (payload.type==="outsourcingMaterialReturn") {
    const entry=typedModuleCatalog.flatMap(m=>m.groups.flatMap(g=>g.entries)).find(e=>e.id==="outsourcing-material-return-list");
    if (!entry || !canOpenEntry(entry) || accountSetSwitching.value) return;
    return openVendorReturn(entry, payload.billNo);
  }
  void openDocumentFromModule({
    type: payload.type,
    billNo: payload.billNo,
    sourceLineNo: payload.sourceLineNo
  });
}

async function pushMaterialScrapFromIssue(payload: { issueBillNo: string; expectedVersion?: string; parentLineId?: string }) {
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
    || materialScrapOverrideInFlight.value
  ) {
    const message = "材料报废单正在保存、预览、切换账套/单据或取得编辑锁，完成后才能再次下推。";
    formMessage.value = message;
    materialIssueFormRef.value?.setMessage(message);
    return;
  }
  materialScrapPushInFlight.value = true;
  try {
    if (!current()) return;
    const result = await pushDownMaterialIssueScrap(issueBillNo,payload.expectedVersion,undefined,payload.parentLineId);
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
    await openDocumentFromModule({type:"materialScrap", billNo, createdDraft:true});
  } finally {
    materialScrapPushInFlight.value = false;
  }
}

async function openMasterDataImport(payload: { listKey: string; type?: "productVehicle" | "productOe" | "customerMaterialPrice" | "supplierMaterialPrice" }) {
  if (payload.listKey.endsWith("-material-price") ? !partnerManage(payload.listKey) : !session.hasPermission(payload.listKey === "product-fitment" ? fitmentPermissions.manage : payload.listKey === "product-master-list" ? PERMISSIONS.MASTER_PRODUCT_WRITE : PERMISSIONS.MASTER_DATA_MANAGE)) {
    return;
  }
  const definition = masterDataImportDefinitionForList(payload.listKey,payload.type);
  if (!definition) {
    return;
  }
  const guard = !!tabs.activeTab.value?.discardOnLeave;
  const approval = guard ? await tabs.confirmLeave(masterDataImportTabId) : undefined;
  if (guard && !approval) return;
  const opened = tabs.openTab({
    id: masterDataImportTabId,
    title: "Excel 导入",
    module: "基础资料",
    kind: "shell",
    dirty: false
  },undefined,approval);
  if (!opened) {
    return;
  }
  activeModuleName.value = "基础资料";
  modulePanelOpen.value = false;
  const scope = importScope.value;
  void nextTick(() => {
    if (scope !== importScope.value || accountSetSwitching.value || activeEntryId.value !== masterDataImportTabId) return;
    masterDataImportPageRef.value?.openForList(payload.listKey,payload.type);
  });
}

function requestTabClose(tabId: string) {
  if (tabId === masterDataImportTabId && masterDataImportCommitting.value) {
    notifyMasterDataImportNavigationBlocked();
    return;
  }
  if (
    tabId === tabs.activeTabId.value && activeEntryId.value === materialScrapTabId
    && (
      accountSetSwitching.value
      || materialScrapMutationInFlight.value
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
    pendingTab.entryId === materialScrapTabId
    && (
      accountSetSwitching.value
      || materialScrapMutationInFlight.value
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
  if (listKey === "product-fitment") {
    void openEntry(fitmentShortcut);
    return;
  }
  if (listKey.endsWith("-material-price") && partnerManage(listKey)) {
    const entry = typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries)).find(e => e.id === listKey);
    if (entry) void openEntry(entry);
    return;
  }
  if (!session.hasPermission(listKey === "product-master-list" ? PERMISSIONS.MASTER_PRODUCT_READ : PERMISSIONS.MASTER_DATA_MANAGE)) {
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
    permission: PERMISSIONS.SYSTEM_ACCOUNT_SET_MANAGE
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
  if (collab.writing.value) {
    selectedAccountSetCode.value = session.accountSetCode.value;
    accountSetSwitchMessage.value = "请等待协同操作完成后切换账套。";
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
    || materialScrapPushInFlight.value
    || materialScrapOverrideInFlight.value
  ) {
    selectedAccountSetCode.value = session.accountSetCode.value;
    accountSetSwitchMessage.value = "材料报废单正在保存、预览、切换或下推，完成前不能切换账套。";
    formMessage.value = accountSetSwitchMessage.value;
    return;
  }
  if (tabs.tabs.value.some(tab=>tab.settling || tab.pendingWrites)) {
    accountSetSwitchMessage.value = "请等待当前单据提交完成后切换账套。";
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
  const owner = session.loginEpoch.value;
  if (!await appFeedback.confirm({ title: "确认操作", message: confirmMessage, danger: true })) {
    selectedAccountSetCode.value = session.accountSetCode.value;
    accountSetSwitchMessage.value = "已取消账套切换。";
    return;
  }
  if (owner !== session.loginEpoch.value || accountSetSwitching.value || collab.writing.value ||
      masterDataBatchBusy.value || masterDataImportCommitting.value || materialScrapMutationInFlight.value ||
      materialScrapPushInFlight.value || materialScrapOverrideInFlight.value ||
      tabs.tabs.value.some(t => t.pendingWrites || t.settling || (t.dirty && !dirtyTabs.includes(t)))) {
    selectedAccountSetCode.value = session.accountSetCode.value;
    accountSetSwitchMessage.value = "操作状态已变化，请核对后重新切换。";
    return;
  }
  accountSetSwitching.value = true;
  masterDataImportPageRef.value?.clearSession();
  accountSetSwitchMessage.value = "";
  const epoch = session.loginEpoch.value;
  for (const tab of [...tabs.tabs.value]) {
    const type = documentTypeByFormTabId(tab.entryId ?? tab.id);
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
    invalidateMasterDraftChecks();
    try { localStorage.setItem("erp.account.changed", clientUuid()); } catch { /* focus check */ }
    reloadAfterAccountSetSwitch();
    return;
  }
  selectedAccountSetCode.value = session.accountSetCode.value;
  accountSetSwitching.value = false;
  accountSetSwitchMessage.value = result.message || "账套切换失败。";
  formMessage.value = accountSetSwitchMessage.value;
}

function applyAccountSetSummary(accountSet: SystemAccountSet) {
  session.tenantName.value = accountSet.name;
  session.accountSetCode.value = accountSet.code;
  session.accountSetId.value = accountSet.id || "";
  session.accountSetEnvironment.value = accountSet.environment || "";
  session.accountSetInitialized.value = Boolean(accountSet.initialized);
}

function reloadAfterAccountSetSwitch() {
  tabs.resetTabsSilently();
  session.accountSetId.value="";
  session.authenticatedUsername.value="";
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
  } else if (entryId === materialScrapTabId) {
    materialScrapFormRef.value?.startNew();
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
  const opened = openForm(target.tabId,target.title,target.module);
  if (!opened?.created) return;
  activeModuleName.value = target.module;
  await nextTick();
  if (!current() || tabs.activeTabId.value!==opened.tab.id) return;
  target.ref.value?.startNew();
}

watch(tabs.activeTabId,()=>{
  const tab=tabs.activeTab.value;
  if (tab.stale && !tab.loadingDetail && !tab.dirty && !tab.pendingWrites && !tab.settling) void refreshTab(tab);
},{flush:"post"});

async function refreshTab(tab:WorkTab) {
  if (!tab.billNo || tab.externallyDeleted || tab.loadingDetail || tab.id!==tabs.activeTabId.value) return;
  const no=tab.billNo, account=session.accountSetId.value;
  if (tab.externalConflict && !await appFeedback.confirm({ title: "确认操作", message: "重新加载将丢弃当前未保存修改，确认继续？", danger: true })) return;
  if (documentAppUnmounted || session.accountSetId.value!==account || tab.billNo!==no || tab.externallyDeleted ||
      tab.loadingDetail || tab.id!==tabs.activeTabId.value || tabs.activeTab.value!==tab) return;
  const type=documentTypeByFormTabId(tab.entryId ?? "");
  const current=()=>tabs.activeTab.value===tab && tab.billNo===no && !documentAppUnmounted &&
    account===session.accountSetId.value && !tab.externallyDeleted;
  tab.stale=false;
  tab.loadingDetail=true;
  tab.pendingWrites = Math.max(0, (tab.pendingWrites ?? 0) + 1);
  tab.loadFailed=false;
  try {
    await nextTick();
    let loaded=false;
    if (type) {
      const access=captureDocumentAccess(type);
      const result=await tabDetailRead.run(signal=>fetchDocumentDetail(type,no,signal));
      if (!current() || !access() || !result?.ok || result.data?.document.billNo!==no) return;
      if (!await applyDocumentLock(tab.id,type,no,()=>current() && access(),result.data) || !current()) return;
      const form=openableDocumentTarget(type).ref.value;
      loaded=!!form && form.applyDetail(result.data,"已刷新最新单据",tab.sourceLineNo)!==false;
    } else if (tab.documentType==="cashTransfer") {
      loaded=await cashTransferFormRef.value?.loadByBillNo(no)===true;
    } else {
      const key=tab.listKey ?? (tab.documentType==="productionTask" ? "production-task-form-list" : tab.entryId?.replace(/-form$/, "-list"));
      const target=key ? createListRecordTarget(key) : undefined;
      loaded=await target?.open({billNo:no,id:no})===true;
    }
    if (current() && loaded) {
      tab.externalConflict=false;
      tab.dirty=false;
      tab.loadingDetail=false;
    }
  } catch {
    // Keep the failed document read-only. Never render transport errors.
  } finally {
    tab.loadFailed=!!tab.loadingDetail;
    tab.loadingDetail=false;
    tab.pendingWrites = Math.max(0, (tab.pendingWrites ?? 0) - 1);
  }
}

async function openCreateListRecord(payload: { listKey: string; row?: Record<string, unknown>; mode?: "copy" }) {
  const type = documentPermissionTypeByTabId(payload.listKey);
  const revision = documentPermissionRevision;
  const current = payload.listKey === "bom-list"
    ? () => !documentAppUnmounted && revision === documentPermissionRevision && session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE) && isDeliveryEntryAccessible("bom-list")
    : type ? captureDocumentAccess(type, payload.row && payload.mode !== "copy" ? "read" : "create") : () => true;
  if (!current()) return;
  const target = createListRecordTarget(payload.listKey);
  if (!target) {
    return;
  }
  const no=payload.mode==="copy" ? "" : String((payload.listKey==="bom-list" ? payload.row?.id : payload.row?.billNo) ?? "").trim();
  if (payload.row && !no && payload.mode!=="copy") return;
  const guard = !!tabs.activeTab.value?.discardOnLeave;
  const approval = guard ? await tabs.confirmLeave(tabs.documentTarget(target.tabId,workspaceType(target.tabId),no)) : undefined;
  if (guard && (!approval || !current())) return;
  const opened = openForm(target.tabId,target.title,target.module,no,approval);
  activeModuleName.value = target.module;
  if (opened) opened.tab.listKey=payload.listKey;
  if (opened && no) {
    if (opened.created || opened.tab.loadFailed) await refreshTab(opened.tab);
    if (payload.listKey==="production-task-form-list" && payload.row?.parentLineNo) {
      await nextTick();
      if (current() && tabs.activeTabId.value===opened.tab.id)
        productionTaskFormRef.value?.selectParent(Number(payload.row.parentLineNo));
    }
    return;
  }
  if (opened?.created) {
    await nextTick();
    if (!current() || tabs.activeTabId.value!==opened.tab.id) return;
    opened.tab.pendingWrites = Math.max(0, (opened.tab.pendingWrites ?? 0) + 1);
    try {
      await target.open(payload.row, payload.mode);
    } finally {
      opened.tab.pendingWrites = Math.max(0, (opened.tab.pendingWrites ?? 0) - 1);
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
          return purchaseRequisitionFormRef.value?.loadDocument(billNo);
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
          return bomFormRef.value?.copyFromBom(id);
        }
        if (id) {
          return bomFormRef.value?.loadBom(id);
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
          return productionPlanFormRef.value?.loadPlan(billNo);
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
          return productionTaskFormRef.value?.loadByBillNo(billNo);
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

function openOutsourcingForm(row: Record<string, unknown> | undefined, refValue: InstanceType<typeof OutsourcingDocumentForm> | null) {
  const billNo = row?.billNo == null ? "" : String(row.billNo);
  if (billNo) {
    return refValue?.loadDocument(billNo);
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
  return entry.id !== "role-permission-settings" && showInNavigation(entry.id) && canOpenEntry(entry);
}
const bomSeed = ref({ productCode: "", bomId: "" });
function openBomQuery(row: Record<string, unknown>) {
  const entry = typedModuleCatalog.flatMap(m => m.groups.flatMap(g => g.entries)).find(e => e.id === "bom-query");
  if (!entry || !canOpenEntry(entry) || accountSetSwitching.value) return;
  bomSeed.value = { productCode: String(row.productCode ?? ""), bomId: String(row.id ?? "") };
  void openEntry(entry);
}
watch(session.masterDataSessionKey, () => { routingTarget.value=undefined; bomSeed.value = { productCode: "", bomId: "" }; });
function openMaterialDictionary(id: MaterialDictionary) {
  if (!isMaterialDictionary(id) || accountSetSwitching.value || !canMaintainMasterList(id)) return;
  const entry = typedModuleCatalog.flatMap(module => module.groups.flatMap(group => group.entries))
    .find(candidate => candidate.id === id);
  if (entry) void openEntry(entry);
}
function canOpenEntry(entry: ShellEntry) {
  if (entry.id === "api-tokens") return session.isPlatformAdmin.value;
  const canonical = typedModuleCatalog.flatMap((module) => module.groups.flatMap((group) => group.entries)).find((candidate) => candidate.id === deliveryCatalogEntryId(entry.id));
  if (!canonical || !isImplementedHomeEntry(entry) || !isDeliveryEntryAccessible(entry.id)) return false;
  if (entry.id === "product-fitment") return fitmentAllowed.value;
  if (canonical.id === "security-settings") return canManageSecuritySettings.value;
  if (canonical.id === "notification-provider-settings") return canManageNotificationProviderSettings.value;
  if (canonical.id === "user-role-list" || canonical.id === "role-permission-settings") return canManageRolePermissions.value;
  if (canonical.id === "account-set-settings") return isAdminUser.value;
  return hasEntryPermission(canonical, permission => session.hasPermission(permission));
}
function templateFailure(result:{accountConflict?:boolean;status?:number;message?:string}) {
  const conflict=result.accountConflict?"账套已切换":"模板版本或状态冲突";
  const detail=result.message||"请刷新后重试。";
  return result.status===409?(detail.includes(conflict)?detail:conflict+"。"+detail):result.message||"打印模板操作失败。";
}
async function templateAction(action:string,row:PrintTemplateConfig,name?:string,scope?:string) {
  if(printBusy.value || printTemplateEdited.value || printDesigning.value || !printTemplates.value.includes(row)) return;
  selectPrintTemplate(row.documentType,row.templateCode);
  if(action==="design" || action==="history") {
    printDesigning.value=true;
    pendingPrintHistory.value = action === "history";
    return;
  }
  if(action==="default" || action==="restore") return persistPrintTemplate(action);
  if(action==="clone" || action==="new") {
    if(action==="new" && (!name || name.length>120)) return;
    if(action==="new") printTemplateForm.roleCode=scope||"";
    const created=await persistPrintTemplate("clone",name);
    if(!created || !printTemplateForm.editLayout || activeEntryId.value!=="print-template-settings") return;
    printDesigning.value=true;
    return;
  }
  if(row.isBuiltin || !row.version || !["archive","rename"].includes(action)) return;
  const archive=action==="archive";
  if(archive && row.isDefault) {printTemplateMessage.value="请先切换默认模板，再删除。";return;}
  if (archive) {
    const epoch=printLoadEpoch, account=session.accountSetId.value;
    if(!await appFeedback.confirm({ title: "确认操作", message: "确定删除「"+row.templateName+"」？模板将归档，保留历史修订。", danger: true })) return;
    if (epoch!==printLoadEpoch || account!==session.accountSetId.value || accountSetSwitching.value ||
        !canManagePrintTemplates.value || printBusy.value || printTemplateEdited.value || printDesigning.value ||
        activeEntryId.value!=="print-template-settings" || !printTemplates.value.includes(row) || row.isDefault) return;
  }
  const templateName=name;
  if(!archive && (!templateName || templateName.length>120)) {if(templateName!==undefined) printTemplateMessage.value="名称须为 1 至 120 字";return;}
  const pending=beginTemplateSave();
  try {
    const expectedVersion=row.version;
    const result=archive?await archivePrintTemplate(row.documentType,row.templateCode,{expectedVersion},pending.signal)
      :await renamePrintTemplate(row.documentType,row.templateCode,{expectedVersion,templateName:templateName!},pending.signal);
    if(!pending.current()) return;
    if(!result.ok) {printTemplateMessage.value=templateFailure(result);return;}
    const fresh=await fetchPrintTemplates(pending.signal);
    if(!pending.current()) return;
    if(!fresh.ok) {printTemplateMessage.value="操作已完成，列表刷新失败，请重新打开。";return;}
    printTemplates.value=fresh.data;
    printTemplateMessage.value=fresh.message || (archive?"已归档，历史修订保留":"模板已重命名");
  } finally {pending.finish();}
}
async function loadPrintTemplates(target?: PrintShortcut) {
  if (printTemplateSaving.value || accountSetSwitching.value || !canManagePrintTemplates.value) return;
  if (target) printDesigning.value = false;
  const epoch = ++printLoadEpoch;
  const signal = newPrintRequest();
  const accountCode = session.accountSetCode.value;
  printTemplates.value = [];
  const account = session.accountSetId.value;
  const role = session.userRoleCode.value;
  const [result, capabilities] = await Promise.all([
    fetchPrintTemplates(signal),
    getPrintCapabilities(signal)
  ]);
  if (signal.aborted || accountSetSwitching.value || !canManagePrintTemplates.value || accountCode !== session.accountSetCode.value
      || epoch !== printLoadEpoch || account !== session.accountSetId.value || role !== session.userRoleCode.value) return;
  printCapabilities.value = capabilities ?? [];
  printTypes.value = capabilities?.map(({ documentType, label }) => ({ documentType, documentTitle: label })) ?? printTemplateDocumentTypes;
  printTemplates.value = result.data;
  if (printTemplateEdited.value) return;
  printTemplateMessage.value = result.message;
  if (target) {
    if (activeEntryId.value !== "print-template-settings") return;
    const row = result.data.find(t => t.documentType === target.type && t.templateCode === target.code);
    if (!row) {
      printTemplateMessage.value ||= "当前模板已变更，请从列表重新选择";
      return;
    }
    selectPrintTemplate(row.documentType, row.templateCode);
    printDesigning.value = target.design;
  } else {
    selectPrintTemplate(printTemplateForm.documentType);
    printTemplateMessage.value = result.message;
  }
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
  const layout: PrintTemplateConfig["editLayout"] = template.editLayout && JSON.parse(JSON.stringify(template.editLayout));
  Object.assign(printTemplateForm, { version: template.version, isBuiltin: template.isBuiltin, editLayout: layout,
    hasDraft: template.hasDraft, publishedRevisionNo: template.publishedRevisionNo, draftRevisionNo: template.draftRevisionNo });
  if (layout?.schemaVersion===1) template = { ...template, companyName: layout.header.companyName, headerNote: layout.header.headerNote,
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

async function persistPrintTemplate(action: "clone" | "draft" | "publish" | "default" | "restore" | "history", newName?:string) {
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
    if (!template.templateName.trim() || template.templateName.length>120) {
      printTemplateMessage.value = "请填写不超过 120 字的模板名称。";
      return;
    }
    if (!printCapability.value) { printTemplateMessage.value = "字段字典加载失败，请重新打开。"; return; }
    const error = template.editLayout.schemaVersion===2
      ? widths(template.editLayout).warning || (isPrintLayoutV2(template.editLayout,printCapability.value)?"":"请检查纸张、文字、列宽和签章设置")
      : validateDraftLayoutLocally(template.editLayout,printCapability.value);
    if (error) { printTemplateMessage.value = error; return; }
  }
  if (action === "clone" && inactivePrintRole.value) {
    printTemplateMessage.value = "当前角色不可用，请选择启用的角色后新建。";
    return;
  }
  if (action === "clone" && printTemplateEdited.value && printTemplateForm.editLayout) {
    printTemplateMessage.value = "请先保存当前草稿，再基于该版本新建副本。";
    return;
  }
  if (action === "history") {
    pendingPrintHistory.value = true;
    return;
  }
  const pending = beginTemplateSave();
  try {
    const form = { ...printTemplateForm };
    const { documentType: type, templateCode: code, roleCode } = form;
    const expectedVersion = form.version!;
    const restore = action === "restore";
    const current = printTemplates.value.find(row => !row.isBuiltin && row.enabled && row.isDefault
      && row.documentType === type && (row.roleCode || "") === (roleCode || ""));
    if (restore && current && !validVersion(current.version)) return;
    const result = action === "clone"
      ? await clonePrintTemplate(type, { sourceTemplateCode: code, templateCode: "COPY-" + Date.now(),
          templateName: newName || (form.templateName || "标准模板").slice(0, 115) + " 副本", roleCode }, pending.signal)
      : action === "draft"
      ? await savePrintDraft(type, code, { expectedVersion, layout: form.editLayout!, roleCode, templateName: form.templateName }, pending.signal)
      : action === "publish"
      ? await publishPrintTemplate(type, code, { expectedVersion, setAsDefault: form.isDefault }, pending.signal)
      : await setPrintDefault(type, { roleCode, templateCode: restore ? "BUILTIN_STANDARD" : code,
          expectedVersion: restore ? current?.version : expectedVersion }, pending.signal);
    if (!pending.current()) return;
    if (!result.ok || !result.data) {
      if (!pending.unchanged()) return;
      printTemplateMessage.value = templateFailure(result);
      return;
    }
    let saved = result.data;
    let warning = "";
    if (action === "publish" || action === "default" || restore) {
      const fresh = await fetchPrintTemplates(pending.signal);
      if (!pending.current()) return;
      printTemplates.value = fresh.ok ? fresh.data : [];
      if (!pending.unchanged()) return;
      if (!fresh.ok) {
        printTemplateMessage.value = "操作已完成，列表刷新失败，请重新打开。";
        return;
      }
      warning = fresh.message;
      saved = fresh.data.find(row => row.documentType === type && row.templateCode === saved.templateCode) ?? saved;
    } else {
      upsertPrintTemplate(saved);
    }
    if (!pending.unchanged()) return;
    applyPrintTemplateToForm(saved);
    if (action === "draft") printTemplateForm.isDefault = form.isDefault;
    printTemplateEdited.value = false;
    printTemplateMessage.value = warning || { clone: "已新建草稿副本", draft: "草稿已保存，发布后生效", publish: "模板已发布",
      default: "已设为当前范围默认", restore: roleLabel(printRoleOptions.value, roleCode) + "范围已恢复系统内置默认" }[action];
    return true;
  } finally {
    pending.finish();
  }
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
async function openDocumentFromList(payload: { type: OpenableDocumentType; row: Record<string, unknown> }) {
  return openDocumentFromModule({type:payload.type,billNo:String(payload.row.billNo ?? "")});
}
async function openDocumentFromModule(
  payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null; createdDraft?: boolean; collaborationContext?: CollaborationContext },
) {
  const {type,collaborationContext}=payload;
  const billNo=payload.billNo.trim();
  if (!billNo || !captureDocumentAccess(type)()) return;
  const target=openableDocumentTarget(type);
  const request={entryId:target.tabId,documentType:type,title:target.title,module:target.module,billNo,collaborationContext};
  if (tabs.tabs.value.some(t=>t.documentType===type && t.billNo===billNo)) {
    const guard = !!tabs.activeTab.value?.discardOnLeave;
    const approval = guard ? await tabs.confirmLeave(tabs.documentTarget(target.tabId,type,billNo)) : undefined;
    if (guard && (!approval || !captureDocumentAccess(type)())) return;
    const existing=tabs.openDocumentTab(request,approval);
    if (!existing) return;
    if (existing.tab.loadFailed) await refreshTab(existing.tab);
    if (payload.sourceLineNo && tabs.activeTab.value===existing.tab) {
      await nextTick();
      existing.tab.sourceLineNo=payload.sourceLineNo;
      highlightedSourceBillNo.value=billNo;
      highlightedSourceLineNo.value=payload.sourceLineNo;
      await nextTick();
      scrollHighlightedSourceLineIntoView();
    }
    return;
  }
  const current=captureDocumentAccess(type,"read",type+":"+billNo);
  const origin = tabs.activeTabId.value;
  const result=await fetchDocumentDetail(type,billNo);
  if (!current() || tabs.activeTabId.value !== origin) return;
  const guard = !!tabs.activeTab.value?.discardOnLeave;
  const approval = guard ? await tabs.confirmLeave(tabs.documentTarget(target.tabId,type,billNo)) : undefined;
  if (guard && (!approval || !current())) return;
  const opened=tabs.openDocumentTab(request,approval);
  if (!opened?.created) {
    if (!opened && payload.createdDraft) tabs.overflowMessage.value=createdDraftTabOverflowMessage(target.title,billNo);
    return false;
  }
  const tab=opened.tab;
  activeModuleName.value=target.module;
  tab.sourceLineNo=payload.sourceLineNo ?? undefined;
  if (!result.ok || result.data?.document.billNo!==billNo) {
    tab.loadFailed=true;
    return;
  }
  tab.loadingDetail=true;
  tab.pendingWrites = Math.max(0, (tab.pendingWrites ?? 0) + 1);
  try {
    if (!await applyDocumentLock(tab.id,type,billNo,current,result.data)) return;
    await nextTick();
    if (!current() || tabs.activeTabId.value!==tab.id) return;
    const form=target.ref.value;
    if (!form || form.applyDetail(result.data,"",payload.sourceLineNo ?? null)===false) return;
    tab.loadingDetail=false;
    highlightedSourceBillNo.value=billNo;
    highlightedSourceLineNo.value=payload.sourceLineNo ?? null;
    scrollHighlightedSourceLineIntoView();
    if (type!=="salesOrder") clearActiveDirty();
  } finally {
    tab.loadFailed=!!tab.loadingDetail;
    tab.loadingDetail=false;
    tab.pendingWrites = Math.max(0, (tab.pendingWrites ?? 0) - 1);
  }
}

function createdDraftTabOverflowMessage(title: string, billNo: string) {
  return `已生成${title}草稿 ${billNo}，但当前页签已满，未自动打开。请关闭非必要页签后，从${title}列表查询该单据。`;
}

function openableDocumentTarget(type: OpenableDocumentType): { tabId: string; title: string; module: string; ref: { value: { applyDetail: (detail: DocumentDetail, message?: string, sourceLineNo?: number | null) => boolean | void; startNew: () => void } | null } } {
  switch (type) {
    case "salesOut": return {tabId:outboundTabId,title:"销售出库单",module:"销售管理",ref:outboundFormRef};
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
  const writable = detail?.document.status !== "AUDITED" && hasDocumentPermission(session.hasPermission, type, "lock");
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
  tab.lockedObjectId = writable || lock.data?.readOnly ? billNo : undefined;
  if (!lock.ok || !lock.data) {
    tab.lockReadOnly = true;
    tab.lockMessage = lock.message || "单据锁状态异常，已转只读";
    tab.lockCanOverride = false;
    return true;
  }
  applyLockStateToTab(tabId, lock.data);
  return true;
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
  const type = documentTypeByFormTabId(tab.entryId ?? tab.id);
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
async function planOrderLine(row: Record<string, unknown>) {
  const source = captureDocumentAccess("salesOrder");
  const target = captureDocumentAccess("productionPlan", "create", "productionPlan");
  if (!source() || !target() || !row.sourceOrderLineId || !row.sourceBillNo || accountSetSwitching.value) return;
  const opened = openForm(productionPlanTabId, "生产计划", "生产管理");
  if (!opened?.created) return;
  await nextTick();
  if (source() && target() && tabs.activeTabId.value === opened.tab.id) {
    await productionPlanFormRef.value?.fromSalesOrder(String(row.sourceBillNo), String(row.sourceOrderLineId), String(row.backlogQty));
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
    .filter(line => line.lineFrozenStatus !== "FROZEN" && (!row.sourceOrderLineId || row.sourceOrderLineId === line.sourceOrderLineId))
    .map(line => ({ ...toPendingPushLine({ ...line, remainingQty: line.availableNoticeQty ?? line.remainingQty }, "shippedQty"),
      unit: line.unit, sourceOrderId: line.sourceOrderId, sourceOrderLineId: line.sourceOrderLineId, sourceVersion: result.data!.order.version, sourceOrderNo: sourceBillNo }))
    .filter((line) => line.remainingQty > 0);
  if (lines.length === 0) {
    formMessage.value = `销售订单 ${sourceBillNo} 已无剩余可通知数量`;
    return;
  }
  const opened=openForm(deliveryNoticeTabId,"发货通知单","销售管理");
  if (!opened?.created) return;
  activeModuleName.value="销售管理";
  await nextTick();
  if (!current() || tabs.activeTabId.value!==opened.tab.id) return;
  deliveryNoticeFormRef.value?.applyPushDownDraft({
    billNo: "",
    sourceOrderNo: sourceBillNo,
    partyId: result.data.order.partyId,
    partyCode: result.data.order.customerCode || "",
    partyName: result.data.order.customer || "",
    billDate: dateText,
    ...sourceFx(result.data.order),
    department: result.data.order.department || "销售部",
    ownerName: session.userName.value || result.data.order.ownerName || "",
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
  if (result.data.document.status !== "AUDITED" || result.data.document.closeStatus === "CLOSED" || result.data.document.frozenStatus === "FROZEN") {
    formMessage.value = `发货通知单 ${sourceBillNo} 未审核、已关闭或已冻结，不能下推销售出库`;
    return;
  }
  const today = new Date();
  const dateText = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0")
  ].join("-");
  const lines = result.data.lines
    .filter(line => !line.lineClosed && line.lineFrozenStatus !== "FROZEN")
    .map((line) => ({
      productId: String(line.productId ?? ""),
      productCode: String(line.productCode ?? ""),
      productName: String(line.productName ?? ""),
      spec: String(line.spec ?? ""),
      warehouseCode: String(line.warehouseCode ?? ""),
      sourceOrderNo: String(line.sourceOrderNo ?? ""),
      sourceLineNo: Number(line.sourceLineNo ?? line.lineNo ?? 0),
      unit: line.unit, customerMaterialCode: line.customerMaterialCode, customerPoNo: line.customerPoNo, customerOrderNo: line.customerOrderNo,
      sourceNoticeId: result.data!.document.id, sourceNoticeLineId: line.noticeLineId,
      sourceVersion: result.data!.document.version, pickingQty: line.pickingQty, packedQty: line.packedQty,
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
  const opened=openForm(outboundTabId,"销售出库单","销售管理");
  if (!opened?.created) return;
  activeModuleName.value="销售管理";
  await nextTick();
  if (!current() || tabs.activeTabId.value!==opened.tab.id) return;
  outboundFormRef.value?.applyPushDownDraft({
    billNo: "",
    sourceOrderNo: sourceBillNo,
    partyId: result.data.document.partyId,
    partyCode: result.data.document.customerCode || "",
    partyName: result.data.document.customer || "",
    billDate: dateText,
    ...sourceFx(result.data.document),
    department: result.data.document.department || "销售部",
    ownerName: session.userName.value || result.data.document.ownerName || "",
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
    .filter(line => Number(line.receivableWithTolerance ?? line.remainingQty) > 0)
    .map(line => {
      const pending = toPendingPushLine(line, "receivedQty");
      return { ...pending, qty:pending.remainingQty > 0 ? pending.qty : "", sourceOrderNo:sourceBillNo, sourceVersion };
    });
  if (lines.length === 0) {
    blocked("订单行已关闭、冻结或无剩余可入数量");
    return;
  }
  const opened=openForm(purchaseInTabId,"采购入库单","采购管理");
  if (!opened) return blocked("无法打开采购入库单，请检查未保存内容或关闭部分页签（上限 20 个）");
  activeModuleName.value = "采购管理";
  await nextTick();
  if (!current()) return;
  if (tabs.activeTabId.value !== opened.tab.id || !purchaseInFormRef.value)
    return blocked("入库页签未就绪，请重新选择订单行");
  purchaseInFormRef.value.applyPushDownDraft({
    billNo: "",
    sourceOrderNo: sourceBillNo,
    partyId: result.data.document.partyId,
    partyCode: result.data.document.supplierCode || "",
    billDate: dateText,
    ...sourceFx(result.data.document),
    department: result.data.document.department || "采购部",
    ownerName: session.userName.value || result.data.document.ownerName || "",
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
function toPendingPushLine(line: { lineNo?: number | string; productId?: string; productCode?: string; productName?: string; spec?: string; warehouseCode?: string; qty?: number | string; unitPrice?: number | string; shippedQty?: number | string; receivedQty?: number | string; remainingQty?: number | string; availableNoticeQty?: number | string; customerMaterialCode?: string; customerPoNo?: string; customerOrderNo?: string; lineRemark?: string; planDeliveryDate?: string }, executedField: "shippedQty" | "receivedQty"): PendingPushLine {
  const sourceQty = normalizedQty(line.qty);
  const executedQty = normalizedQty(line[executedField]);
  const remainingQty = remainingLineQty(line);
  return {
    productId: String(line.productId ?? ""),
    productCode: String(line.productCode ?? ""),
    productName: String(line.productName ?? ""),
    spec: String(line.spec ?? ""),
    warehouseCode: String(line.warehouseCode ?? ""),
    sourceLineNo: normalizedOptionalInt(line.lineNo),
    sourceQty,
    executedQty,
    remainingQty,
    selected: false,
    qty: String(line.remainingQty ?? remainingQty),
    ...tradeSnapshot(line), priceSource:"SOURCE", taxRate:(line as {taxRate?:string|number}).taxRate ?? 13,
    customerMaterialCode: String(line.customerMaterialCode ?? ""),
    customerPoNo: String(line.customerPoNo ?? ""),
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
function canActOnMaster(record: MasterRecordState, action: "audit" | "delete" | "write") {
  return record.type === "product" ? session.hasPermission({ audit: PERMISSIONS.MASTER_PRODUCT_AUDIT, delete: PERMISSIONS.MASTER_PRODUCT_DELETE, write: PERMISSIONS.MASTER_PRODUCT_WRITE }[action]) : canMaintainMasterRecord(record);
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
  if (definition.type === "productCategory") form.expectedParentId = String(row?.parentId ?? "");
  if (definition.type === "product") form.categoryId = String(row?.categoryId ?? "");
  form.status = normalizeMasterStatus(row?.status ?? form.status ?? "启用");
  form.auditStatus = row ? normalizeMasterAuditStatus(row.auditStatus) : "草稿";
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

async function openMasterRecord(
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
    if (tabs.activeTab.value?.discardOnLeave) {
      const approval = await tabs.confirmLeave(tabId);
      if (!approval || !tabs.selectTab(tabId,approval)) return;
    } else tabs.activeTabId.value = tabId;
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
    productId: persisted && typeof payload.row?.id === "string" ? payload.row.id : "",
    originalCode: persisted ? code : "",
    version,
    sparsePatch: requiresVersion,
    statusUpdating: false,
    saving: false,
    attachmentBusy: false,
    attachmentBlocked: false,
    recordSession: session.masterDataSessionKey.value,
    recordAccount: session.accountSetId.value,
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
  const guard = !!tabs.activeTab.value?.discardOnLeave;
  const approval = guard ? await tabs.confirmLeave(tabId) : undefined;
  if (guard && !approval) return;
  const opened = tabs.openTab({
    id: tabId,
    title: actionTitle,
    module: masterModule(payload.listKey),
    kind: "form",
    dirty: options.mode === "create" || options.mode === "copy"
  },undefined,approval);
  if (!opened) {
    return;
  }
  masterRecords[tabId] = nextRecord;
  if (options.mode === "create" && definition.type === "product") {
    void preferPieceUnit(masterRecords[tabId]);
  }
}

// Only approved, enabled candidates from the current account may supply a default.
const touchedUnits = new WeakSet<MasterRecordState>();
async function preferPieceUnit(record: MasterRecordState) {
  const account = session.accountSetId.value;
  const identity = session.masterDataSessionKey.value;
  const current = () => account === session.accountSetId.value && identity === session.masterDataSessionKey.value &&
    masterRecords[record.id] === record && !record.originalCode && !record.saving && !touchedUnits.has(record) &&
    record.form.unit === record.originalForm.unit;
  const first = { keyword:"", page:1, pageSize:1 };
  const exact = await fetchMasterCandidates("unit-master-list", {
    ...first, columnFilters:{code:{operator:"等于", value:"件"}}
  });
  if (!current() || !exact.ok) return;
  if (exact.data?.rows.some(row => row.code === "件")) {
    record.originalForm.unit = record.form.unit = "件";
    return;
  }
  const fallback = await fetchMasterCandidates("unit-master-list", first);
  const code = fallback.ok && fallback.data?.rows[0]?.code;
  if (current() && code) record.originalForm.unit = record.form.unit = String(code);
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

function copyActiveProduct() {
  const record = activeMasterRecord.value;
  if (!record?.originalCode || record.type !== "product" || activeMasterRecordDirty.value
    || record.saving || record.statusUpdating || record.attachmentBusy || !canMaintainMasterRecord(record)) return;
  openCopyMasterData({ listKey: record.listKey, row: { ...record.form } });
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
function updateActiveMasterField(name: string, value: string, referenceId?: string) {
  const record = activeMasterRecord.value;
  if (!record || record.readOnly || record.statusUpdating || record.saving || !canMaintainMasterRecord(record)) {
    return;
  }
  if (!isMasterDataFieldEditable(record.type, record.form.auditStatus, name)) {
    record.error = "已审核物料可维护参考价格、默认仓库、供应商及附件。库存预警请从库存预警入口按仓设置。管理员还可调整超收和超产比例。";
    return;
  }
  if (name === "unit") touchedUnits.add(record);
  record.form[name] = value;
  if (record.type === "productCategory" && name === "parentCode") record.form.expectedParentId = referenceId ?? "";
  if (record.type === "product" && name === "category") record.form.categoryId = referenceId ?? "";
  if (record.fields.some(field => field.name === name && field.reference)) record.form[name + "Code"] = referenceId ?? "";
  if (!record.editing && record.type === "productName" && name === "name") {
    record.form.code = value.trim();
  }
  clearInactiveMasterFields(record);
  record.error = "";
  markActiveDirty();
}

function setMasterAttachmentBlocked(recordId: string, blocked: boolean) {
  const record = masterRecords[recordId];
  if (record?.type === "product") record.attachmentBlocked = blocked;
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

async function openNewActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (!record || record.saving || record.attachmentBusy || !canMaintainMasterRecord(record)) {
    return;
  }
  if (tabs.activeTab.value?.dirty && !await appFeedback.confirm({ title: "确认操作", message: "当前资料有未保存改动，确认新建空白资料？" })) {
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
const masterDraftRead = useReadChannel(15_000);
const masterMaintenanceContext = computed(() => {
  const user = session.masterDataSessionKey.value;
  const account = session.accountSetId.value;
  const rights=[PERMISSIONS.MASTER_DATA_MANAGE,PERMISSIONS.MASTER_PRODUCT_WRITE,PERMISSIONS.MASTER_PRODUCT_AUDIT,PERMISSIONS.MASTER_PRODUCT_DELETE]
    .filter(code=>session.hasPermission(code));
  return isAuthenticated.value && user && account && rights.length
    ? JSON.stringify([user, account, rights]) : "";
});
// Reject in-flight receipts even if the original account or grant returns later.
let masterMaintenanceRevision = 0;
function invalidateMasterDraftChecks() {
  masterMaintenanceRevision++;
  masterDraftRead.cancel();
  for (const record of Object.values(masterRecords)) {
    if (!record.draftCheckContext) continue;
    record.draftCheckContext = undefined;
    record.error = "资料已保存，状态或版本未确认，请刷新列表后查看。";
  }
}
watch(masterMaintenanceContext, invalidateMasterDraftChecks, { flush: "sync" });
onBeforeUnmount(invalidateMasterDraftChecks);

// Only the visible, saved record owns this read. Refocusing a suspended tab can resume it.
watch(() => {
  const record = activeMasterRecord.value;
  return record?.draftCheckContext && !record.saving && !accountSetSwitching.value
    && record.draftCheckContext === masterMaintenanceContext.value
    ? record : null;
}, (record, previous) => {
  masterDraftRead.cancel();
  if (previous && masterRecords[previous.id] !== previous) previous.draftCheckContext = undefined;
  if (!record) return;
  const target = captureMasterTarget(record);
  if (!target.valid()) return;
  const id = record.productId;
  const current = () => target.valid() && activeMasterRecord.value === record && record.productId === id;
  const fail = () => {
    if (!current()) return;
    record.draftCheckContext = undefined;
    record.error = "资料已保存，状态或版本未确认，请刷新列表后查看。";
  };
  void masterDraftRead.run(signal => fetchListRows(record.listKey, {
    page: 1, pageSize: 2, keyword: "", status: "",
    columnFilters: { code: { operator: "等于", value: target.code } }
  }, { signal }), check => {
    if (!current()) return;
    const row = check.data?.rows?.[0];
    if (!check.ok || check.data?.total !== 1 || check.data.rows.length !== 1 || !row
      || row.id !== id || row.code !== target.code || masterVersion(row.version) !== 0
      || !isMasterDataDraft(row.auditStatus)) return fail();
    // Do not replace field edits made while the version was loading.
    record.originalForm.auditStatus = record.form.auditStatus = "草稿";
    record.version = 0;
    record.draftCheckContext = undefined;
  }, fail);
}, { flush: "sync" });

async function saveActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (!record || record.readOnly || record.statusUpdating || record.saving || record.draftCheckContext || !canMaintainMasterRecord(record)) {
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

function captureMasterTarget(record: MasterRecordState, action: "audit" | "delete" | "write" = "write") {
  const { id, type, originalCode, productId } = record;
  const tab = tabs.tabs.value.find(item => item.id === id);
  const context = masterMaintenanceContext.value;
  const revision = masterMaintenanceRevision;
  const sameRecord = () => tab && tab.id === id && tabs.tabs.value.includes(tab)
    && masterRecords[id] === record && record.id === id && record.type === type
    && record.originalCode === originalCode && record.productId === productId;
  const valid = () => sameRecord() && !documentAppUnmounted && !!context && masterMaintenanceContext.value === context
    && masterMaintenanceRevision === revision && !accountSetSwitching.value && canActOnMaster(record, action)
    && record.recordSession === session.masterDataSessionKey.value && record.recordAccount === session.accountSetId.value;
  return { tab, type, code: originalCode, valid, sameRecord };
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
        expectedId: record.productId,
        ...(record.type === "productCategory" && "parentCode" in patch.changes
          ? { expectedParentId: record.form.expectedParentId } : {}),
        changes: patch.changes
      });
    } else {
      result = await updateMasterData(record.type, record.originalCode, { ...record.form });
    }
  } else {
    const payload = buildMasterDataCreatePayload(record);
    if (record.type === "product") {
      try { serializeCreateOverrides(payload, canSetOverrides.value); }
      catch (error) { record.error = (error as Error).message; return; }
      for (const field of record.fields.filter((candidate) => isProductReferencePriceField(candidate.name))) {
        const serialized = serializeMasterDataPatchValue(field, payload[field.name] ?? "", record.type);
        if (serialized.error) {
          record.error = serialized.error;
          return;
        }
        payload[field.name] = String(serialized.value ?? "");
      }
    }
    result = await createMasterData(record.type, payload, record.recordAccount);
  }
  if (!result.ok) {
    record.error = result.message;
    return;
  }
  const identityCreate = !record.editing && record.sparsePatch
    && ["product", "customer", "supplier", "warehouse"].includes(record.type);
  const valid = target.valid();
  // A permission refresh cannot turn a successful create back into a new submission.
  if (!valid && (!identityCreate || !target.sameRecord() || documentAppUnmounted
    || record.recordSession !== session.masterDataSessionKey.value || record.recordAccount !== session.accountSetId.value)) return;
  const savedRow = result.data?.rows[0] ?? {};
  if (record.editing && record.sparsePatch && (!record.productId || savedRow.id !== record.productId ||
      savedRow.code !== record.originalCode)) {
    record.error = "资料身份已变化，请关闭此页并刷新列表后重新打开。";
    return;
  }
  const savedCode = String(savedRow.code ?? record.form.code ?? record.originalCode).trim();
  if (!savedCode || (target.type === "productName" && String(savedRow.code ?? "").trim() !== expectedNameCode)) {
    if (identityCreate) record.readOnly = true;
    record.error = "保存响应缺少匹配的资料编码，请刷新列表确认。";
    return;
  }
  const nextTabId = masterRecordTabId(record.listKey, savedCode);
  // The list can open the persisted record before the create response reaches this tab.
  if (target.tab.id !== nextTabId && (tabs.tabs.value.some(tab => tab !== target.tab && tab.id === nextTabId)
    || masterRecords[nextTabId])) {
    if (identityCreate) {
      record.productId = typeof savedRow.id === "string" ? savedRow.id : "";
      record.originalCode = savedCode;
      record.editing = true;
      record.readOnly = true;
      record.version = null;
    }
    record.error = `资料“${savedCode}”已保存，但正式记录已打开。请勿重复保存，请核对已打开的正式记录并关闭此新增页。`;
    tabs.overflowMessage.value = record.error;
    return;
  }
  mergeMasterDataResponse(record, valid ? savedRow : {});
  for (const field of record.fields) {
    if (field.reference) delete record.form[field.name + "Code"];
  }
  record.attachmentDirtyGroups = [];
  if (!record.editing && typeof savedRow.id === "string") record.productId = savedRow.id;
  record.originalCode = savedCode;
  record.editing = true;
  record.readOnly = !valid;
  record.originalForm = { ...record.form };
  if (identityCreate && (savedRow.version === undefined || savedRow.auditStatus === undefined)) {
    record.version = null;
    if (valid && record.productId.trim() && savedRow.code === savedCode
      && (savedRow.version === undefined || masterVersion(savedRow.version) === 0)
      && (savedRow.auditStatus === undefined || isMasterDataDraft(savedRow.auditStatus))) {
      record.draftCheckContext = masterMaintenanceContext.value;
    }
  }
  record.error = !record.draftCheckContext && (record.version === null || record.form.auditStatus === "状态未知")
    ? "资料已保存，状态或版本未确认，请刷新列表后查看。" : "";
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
  if (record.type === "productCategory" && record.form.parentCode) writableFields.add("expectedParentId");
  if (record.type === "product" && record.form.categoryId) writableFields.add("categoryId");
  record.fields.forEach((field) => {
    if (!field.readonly) {
      writableFields.add(field.reference && record.form[field.name + "Code"] ? field.name + "Code" : field.name);
    }
    if (field.fileDataName) {
      writableFields.add(field.fileDataName);
    }
  });
  return Object.fromEntries(
    Object.entries(record.form).filter(([field]) => writableFields.has(field))
  );
}

function masterAuditState(record: MasterRecordState): MasterAuditState {
  return {
    id: record.productId, code: record.originalCode, version: record.version,
    auditStatus: record.originalForm.auditStatus,
    canMaintain: canActOnMaster(record, "audit"),
    dirty: isMasterRecordDirty(record) || record.form.auditStatus !== record.originalForm.auditStatus,
    busy: record.statusUpdating || record.saving,
    attachmentBlocked: record.attachmentBusy || record.attachmentBlocked,
    switching: accountSetSwitching.value,
    sessionKey: session.masterDataSessionKey.value, accountId: session.accountSetId.value,
    recordSession: record.recordSession, recordAccount: record.recordAccount
  };
}

async function auditActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (record) await auditMasterRecord(record);
}

async function auditMasterRecord(record: MasterRecordState) {
  const target = captureMasterTarget(record, "audit");
  if (!target.tab || !target.valid()) return;
  if (!canAuditMasterDraft(masterAuditState(record))) {
    if (isMasterRecordDirty(record)) record.error = "存在未保存修改，请先保存或放弃修改后再审核。";
    return;
  }
  record.statusUpdating = true;
  let result;
  try {
    result = await auditMasterData(target.type, target.code, record.version, record.productId);
  } finally {
    record.statusUpdating = false;
  }
  if (!target.valid()) return;
  if (!result.ok) {
    record.error = result.message || "审核失败。";
    return;
  }
  if (!mergeMasterLifecycleResponse(record, result.data?.rows[0])) return;
  record.readOnly = true;
  record.editing = false;
  updateMasterTabTitle(record.id, record.title);
  record.originalForm = { ...record.form };
  record.error = "";
  target.tab.dirty = false;
}

async function reverseAuditActiveMasterRecord() {
  const record = activeMasterRecord.value;
  if (!record || record.statusUpdating || record.saving || record.attachmentBusy || (record.sparsePatch && record.version === null) || !record.originalCode || !canActOnMaster(record, "audit")) {
    return;
  }
  if (isMasterRecordDirty(record)) {
    record.error = "存在未保存修改，请先保存或放弃修改后再反审核。";
    return;
  }
  const target = captureMasterTarget(record, "audit");
  if (!target.tab || !target.valid()) return;
  record.statusUpdating = true;
  let result;
  try {
    result = await reverseAuditMasterData(target.type, target.code, record.version, record.productId);
  } finally {
    record.statusUpdating = false;
  }
  if (!target.valid()) return;
  if (!result.ok) {
    record.error = result.message || "反审核失败。";
    return;
  }
  if (!mergeMasterLifecycleResponse(record, result.data?.rows[0])) return;
  record.editing = canMaintainMasterRecord(record);
  record.readOnly = !record.editing;
  record.originalForm = { ...record.form };
  record.error = "";
  updateMasterTabTitle(record.id, record.editing ? `编辑${record.title}` : record.title);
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
    const result = await setMasterDataStatus(record.type, record.originalCode, nextEnabled, baselineVersion, record.productId);
    if (!result.ok) {
      record.error = result.message || "状态更新失败。";
      return;
    }
    const responseRow = result.data?.rows[0];
    const responseVersion = parseMasterVersion(responseRow?.version);
    const baselineChanged = record.sparsePatch
      && (baselineVersion === null || responseVersion !== baselineVersion + 1 || record.version !== baselineVersion);
    if (!mergeMasterLifecycleResponse(record, responseRow)) return;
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
  if (!record || !isMasterDataDraft(record.form.auditStatus) || record.statusUpdating || record.saving || record.attachmentBusy || (record.sparsePatch && record.version === null) || !record.originalCode || !record.allowDelete || !canActOnMaster(record, "delete")) {
    return;
  }
  if (isMasterRecordDirty(record)) {
    record.error = "存在未保存修改，请先保存或放弃修改后再删除。";
    return;
  }
  if (!await appFeedback.confirm({ title: "确认操作", message: `确定删除当前${record.title}吗？`, danger: true })) {
    return;
  }
  if (record !== activeMasterRecord.value || record.statusUpdating || record.saving || record.attachmentBusy || isMasterRecordDirty(record)) return;
  const target = captureMasterTarget(record, "delete");
  if (!target.tab || !target.valid()) return;
  record.statusUpdating = true;
  let result;
  try {
    result = await deleteMasterData(target.type, target.code, record.version, record.productId);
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
  refreshImportedList(record.listKey);
  appFeedback.success(`已删除${record.type === "unit" ? "单位" : record.title}：${target.code}`);
}

function buildMasterDataPatch(record: MasterRecordState) {
  const changes: Record<string, MasterDataPatchValue> = {};
  for (const field of record.fields) {
    if (overrideFields.includes(field.name) && !canSetOverrides.value) continue;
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
    const referenceCode = field.reference && record.form[field.name + "Code"];
    if (referenceCode || currentValue !== originalValue) {
      if (!isMasterDataFieldEditable(record.type, record.form.auditStatus, field.name)) {
        return { changes: {}, error: `${field.label}在已审核后不能直接修改。` };
      }
      if (referenceCode) {
        changes[field.name + "Code"] = referenceCode;
        continue;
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
  if (field.type === "checkbox" || (masterType === "productCategory" && field.name.startsWith("defaultIs"))
    || (masterType === "productName" && field.name === "isUniversal")) {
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
  if (masterType === "product" && overrideFields.includes(field.name)) {
    try { return { value: overrideValue(value), error: "" }; }
    catch (error) { return { value:null, error:field.label + (error as Error).message }; }
  }
  if (masterType === "product" && field.name === "unitVolumeCbm") {
    return /^\d{1,10}(\.\d{1,8})?$/.test(value)
      ? { value, error: "" } : { value: null, error: "单件体积须为非负数，最多 10 位整数、8 位小数。" };
  }
  if (masterType === "product" && ["netWeight","grossWeight"].includes(field.name)) {
    return /^\d{1,16}(\.\d{1,8})?$/.test(value)
      ? { value, error: "" } : { value:null, error:field.label+"须为非负数，最多 16 位整数、8 位小数。" };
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
  record.form.auditStatus = normalizeMasterAuditStatus(row.auditStatus);
  if (record.sparsePatch) record.version = parseMasterVersion(row.version);
}

function mergeMasterLifecycleResponse(record: MasterRecordState, row: Record<string, unknown> | undefined) {
  if (!record.productId || row?.id !== record.productId || row.code !== record.originalCode) {
    record.error = "资料身份已变化，请关闭此页并刷新列表后重新打开。";
    return false;
  }
  record.form.auditStatus = normalizeMasterAuditStatus(row?.auditStatus);
  if (row?.status !== undefined) record.form.status = normalizeMasterStatus(row.status);
  if (record.sparsePatch) record.version = parseMasterVersion(row.version);
  return true;
}

function isMasterRecordDirty(record: MasterRecordState) {
  return Boolean(tabs.tabs.value.find((tab) => tab.id === record.id)?.dirty);
}

function parseMasterVersion(value: unknown) {
  return masterVersion(value);
}

function normalizeMasterAuditStatus(value: unknown) {
  if (isMasterDataAudited(value)) return "已审核";
  return isMasterDataDraft(value) ? "草稿" : "状态未知";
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
import Bell from "../modules/collaboration/Bell.vue";
import {createCollaboration,collaborationKey,type Task as CollabTask} from "../modules/collaboration/collaboration";
const collab=createCollaboration(type=>captureDocumentAccess(type)(),()=>accountSetSwitching.value || !active);
provide(collaborationKey,collab);
const drawerOverlay = computed(() => collab.drawer.value && railWidth.value === 0);
async function jumpCollab(task:CollabTask,line?:number) {
  const inspection=qualityTarget(task);
  if(inspection){
    if(!qualityAllowed(inspectionEntry) || !session.hasPermission(PERMISSIONS.QUALITY_INSPECTION_VIEW)){
      collab.message.value="没有检验单查看权限，请联系管理员";
      return;
    }
    const owner=collab.scope.value;
    const current=()=>owner===collab.scope.value && qualityAllowed(inspectionEntry) && session.hasPermission(PERMISSIONS.QUALITY_INSPECTION_VIEW);
    const report=await inspections.open(inspection.toLowerCase(),undefined,current);
    if (!current() || report?.id!==tabs.activeTabId.value) return;
    if(report && task.status==="OPEN") report.collaborationContext={taskId:task.id,summary:task.summary};
    return;
  }
  const {docType:type,docNo:billNo}=task;
  if(!type||!billNo||!captureDocumentAccess(type)())return;
  const key=collab.scope.value;
  const special:Record<string,string>={productionPlan:"production-plan-list",productionTask:"production-task-form-list",
    outsourcingWorkOrder:"outsourcing-work-order-list",outsourcingIn:"outsourcing-receipt-list"};
  const collaborationContext=task.status==="OPEN"?{taskId:task.id,summary:task.summary+(line?" · 第"+line+"行":"")}:undefined;
  if(!special[type]) return openDocumentFromModule({type:type as OpenableDocumentType,billNo,sourceLineNo:line,collaborationContext});
  await openCreateListRecord({listKey:special[type],row:{billNo}});
  const t=tabs.activeTab.value;
  if(key!==collab.scope.value||t.documentType!==type||t.billNo!==billNo)return;
  t.collaborationContext=collaborationContext;
  if(line){
    t.sourceLineNo=line;
    await nextTick();
    document.querySelector('[data-testid="production-plan-entry-row"][data-line-no="'+line+'"]')?.scrollIntoView({block:"nearest"});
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

<style scoped>
[data-slot="shell-topbar-collab-slot"] {height:32px;flex-shrink:0;display:flex;align-items:center}
[data-slot="shell-topbar-collab-slot"]:empty {display:none}
</style>
