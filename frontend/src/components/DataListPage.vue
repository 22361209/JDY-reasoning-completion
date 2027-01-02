<template>
  <OrderTracking v-if="listKey === 'purchase-order-tracking' && !masterContextSwitching && session.hasPermission(PERMISSIONS.PURCHASE_ORDER_READ)"
    :key="JSON.stringify([session.masterDataSessionKey.value,session.accountSetId.value,session.hasPermission(PERMISSIONS.PURCHASE_ORDER_AUDIT),session.hasPermission(PERMISSIONS.PURCHASE_IN_CREATE)])"
    :columns="definition.columns" @order="row => emit('openDocument',{type:'purchaseOrder',row})"
    @requisition="billNo => emit('createListRecord',{listKey:'purchase-requisition-list',row:{billNo}})"
    @receive="(row,notify) => emit('pushDownPurchaseIn',row,notify)" />
  <StandardListPage v-else-if="listKey !== 'purchase-order-tracking'" :title="definition.title"
    :detail="isDetailView" :detail-hint="deliveryDetailHint(listKey, true)" :switchable="supportsDetailView && !activePendingTodo" :busy="documentBatchBusy || loading"
    :page="query.page" :pages="Math.ceil(total / query.pageSize)" :left-tree="isMasterList"
    @switch-view="toggleDetailView" @page="goPage" :data-testid="`list-page-${listKey}`">
    <template #before>
    <ReviewDrawer v-if="reviewNo && canPreview" :key="listContext" :owner="listOwner" :type="documentListType"
      :account="session.accountSetId.value" :no="reviewNo" :can-audit="hasListDocumentAction('audit')"
      :busy="documentBatchBusy" @busy="documentBatchBusy=$event" :numbers="reviewNumbers" :drafts="draftNumbers"
      @select="reviewNo=$event" />
    </template>
    <template #filters>
    <ListQueryBar
      :inert="documentBatchBusy"
      ref="queryBar" :terms="query.terms"
      @update:terms="query.terms = $event; if ($event.length) query.keyword = ''"
      :keyword-placeholder="definition.keywordPlaceholder"
      :supports-quick-date-filter="definition.supportsQuickDateFilter"
      :date-from="query.dateFrom"
      :date-to="query.dateTo"
      :expanded="filtersExpanded"
      :has-create="createAction?.visible"
      :has-expanded-filters="isOperationLogList"
      @update-date-range="applyQueryBarDateRange"
      @query="submitQuery"
      @reset="resetQuery()"
      @toggle-expanded="filtersExpanded = !filtersExpanded"
    >
      <template #leading>
        <AppButton v-if="isOperationLogList && query.keyword" size="sm" variant="link" :title="query.keyword"
          @click="query.keyword=''; submitQuery()">旧预设关键词 ×</AppButton>
        <button v-if="activePendingTodo" type="button" class="applied-chip context-chip" data-testid="list-pending-todo-context"
          title="已审核、未关闭、未冻结且有有效剩余，按整单计数。点击查看全部" @click="emit('clearPendingTodo')">
          待办视图：{{ activePendingTodo.label }} ×
        </button>
        <button v-if="activeStockAlertProduct && canReadCurrentList && !masterContextSwitching" type="button"
          class="applied-chip context-chip" data-testid="stock-alert-product-context" @click="emit('clearStockAlertProduct')"
          :title="activeStockAlertProduct.productName + ' · 预警按仓库设置，无记录不代表未设置阈值。点击查看全部'">
          <span>{{ activeStockAlertProduct.productCode }} · {{ activeStockAlertProduct.productName }}</span> ×
        </button>
        <section v-if="listKey === 'task-track-report'" aria-label="任务跟踪筛选">
          <button v-for="(title,key) in trackingModes" :key="key" type="button"
            :aria-pressed="trackingMode === key" @click="applyProductionFilter(key)">{{ title }}</button>
        </section>
        <section v-if="isKitAnalysisList" class="kit-analysis-controls" aria-label="齐套分析口径">
          <div class="kit-analysis-mode-buttons view-pair" role="group" aria-label="分析口径">
            <button type="button" :aria-pressed="kitAnalysisMode === 'TASK'" data-testid="kit-mode-task" @click="switchKitAnalysisMode('TASK')">任务净未领</button>
            <button type="button" :aria-pressed="kitAnalysisMode === 'PLAN'" data-testid="kit-mode-plan" @click="switchKitAnalysisMode('PLAN')">计划总需求估算</button>
          </div>
          <form v-if="kitAnalysisMode === 'TASK'" @submit.prevent="applyProductionFilter('all')">
            <label>任务单号 <input v-model.trim="kitInput" maxlength="128" placeholder="留空查看全部" /></label>
            <AppButton size="sm" variant="secondary" type="submit">现货模拟</AppButton>
            <AppButton size="sm" variant="secondary" type="button" @click="kitInput=''; applyProductionFilter('all')">全部任务</AppButton>
          </form>
          <details data-testid="kit-analysis-scope"><summary>{{ kitAnalysisMode === "TASK" ? "模拟不锁料" : "分计划估算" }}</summary>
            <template v-if="kitAnalysisMode === 'TASK'"><strong v-if="kitTask">仅按本单当前可用现货模拟，不代表跨批锁料；多批交期排队试算请前往生产计划净缺口试算。</strong>仅包含已审核且未关闭、未冻结的任务及用料行；未下推为任务的计划不计入。不预留或分配库存，不代表各任务已获供料保证。</template>
            <template v-else>用于投产前查看每张计划的总需求。不同计划分别估算，不代表同时可领；执行中的未领数量请查看“任务净未领”。</template>
          </details>
        </section>
      </template>
      <template #expanded-fields="{ expanded }">
        <label v-if="expanded && isOperationLogList">
          查看范围
          <select v-model="query.scope" data-testid="operation-log-scope">
            <option value="current">当前账套</option>
            <option v-if="canViewOperationLogPlatformScopes" value="platform">平台</option>
            <option v-if="canViewOperationLogPlatformScopes" value="historical">历史未归属</option>
          </select>
        </label>
        <label v-if="expanded && isOperationLogList">
          模块
          <select v-model="query.module" data-testid="operation-log-module">
            <option value="">全部</option>
            <option v-for="(label,code) in auditLabels.module" :key="code" :value="code">{{ label }}</option>
            <option v-if="query.module && !Object.hasOwn(auditLabels.module,query.module)" :value="query.module">未知选项待核对</option>
          </select>
        </label>
        <label v-if="expanded && isOperationLogList">
          动作
          <select v-model="query.action" data-testid="operation-log-action">
            <option value="">全部</option>
            <option v-for="(label,code) in auditLabels.action" :key="code" :value="code">{{ label }}</option>
            <option v-if="query.action && !Object.hasOwn(auditLabels.action,query.action)" :value="query.action">未知选项待核对</option>
          </select>
        </label>
        <label v-if="expanded && isOperationLogList">
          主体类型
          <select v-model="query.actorType" data-testid="operation-log-actor-type">
            <option value="">全部</option>
            <option v-for="(label,code) in auditLabels.actorType" :key="code" :value="code">{{ label }}</option>
            <option v-if="query.actorType && !Object.hasOwn(auditLabels.actorType,query.actorType)" :value="query.actorType">未知选项待核对</option>
          </select>
        </label>
        <label v-if="expanded && isOperationLogList">
          操作人
          <input v-model="query.operator" data-testid="operation-log-operator" placeholder="操作人" @keydown.enter="submitQuery" />
        </label>
        <label v-if="expanded && isOperationLogList">
          对象类型
          <select v-model="query.targetType" data-testid="operation-log-target-type">
            <option value="">全部</option>
            <option v-for="(label,code) in auditLabels.targetType" :key="code" :value="code">{{ label }}</option>
            <option v-if="query.targetType && !Object.hasOwn(auditLabels.targetType,query.targetType)" :value="query.targetType">未知选项待核对</option>
          </select>
        </label>
      </template>
      <template #preset-row="{ expanded }">
        <div v-if="expanded && isOperationLogList" class="filter-preset-row">
          <label>
            预设名称
            <input v-model="presetName" data-testid="operation-log-preset-name" placeholder="如 红冲审计" @keydown.enter="saveCurrentPreset" />
          </label>
          <label>
            已保存预设
            <select v-model="selectedPresetId" data-testid="operation-log-preset-select">
              <option value="">请选择</option>
              <option v-for="preset in operationLogPresets" :key="preset.id" :value="preset.id">
                {{ preset.name }}（{{ presetScopeLabel(preset) }}）{{ preset.isDefault ? "（默认）" : "" }}{{ preset.readOnly ? "（只读）" : "" }}
              </option>
            </select>
          </label>
          <div class="filter-actions preset-actions">
            <AppButton size="sm" variant="secondary" type="button" data-testid="operation-log-preset-save" @click="saveCurrentPreset">保存预设</AppButton>
            <AppButton size="sm" variant="secondary" type="button" :disabled="!selectedPresetId" data-testid="operation-log-preset-apply" @click="applySelectedPreset">应用预设</AppButton>
            <AppButton size="sm" variant="danger-outline" type="button" :disabled="!selectedPresetId || selectedPreset?.readOnly" data-testid="operation-log-preset-delete" @click="deleteSelectedPreset">删除预设</AppButton>
            <FeedbackToast :message="presetMessage" data-testid="operation-log-preset-message" />
          </div>
        </div>
      </template>
      <template #chips>
        <span v-if="listKey === 'purchase-summary-report' && appliedReport && !filtersExpanded"
          class="applied-chip" data-testid="purchase-summary-filters">
          {{ purchaseFilterCount ? '已生效筛选 ' + purchaseFilterCount : '全部供应商及物料' }}
        </span>
        <button v-for="(filter, field) in columnFilters" :key="field" class="applied-chip" type="button"
          @click="removeColumnFilters([String(field)])">{{ columns.find(c => c.field === field)?.title || '筛选' }} · {{ filterText(String(field),filter.value) }} ×</button>
      </template>
    </ListQueryBar>
    </template>

    <div class="list-toolbar" :inert="documentBatchBusy">
      <ActionBar bar-class="list-toolbar-actions" :actions="documentBatchBusy ? displayedActions.map(item => ({ ...item, enabled: false })) : displayedActions"
        :selected-count="selectedRows.length" :overflow-keys="listOverflowKeys" more-test-id="list-more-actions" @action="handleListAction" />
      <span v-if="selectedRows.length" class="selected-count" role="status" :aria-label="isDetailView ? `已选中 ${selectedRows.length} 条，共 ${selectedUniqueBillRows.length} 张单据` : `已选中 ${selectedRows.length} 条`">
        <span class="list-wide-label">已选中 </span>{{ selectedRows.length }} 条<span v-if="isDetailView"> · {{ selectedUniqueBillRows.length }} 张<span class="list-wide-label">单据</span></span>
      </span>
      <AppButton v-if="canPreview" type="button" data-testid="toggle-review" aria-label="速览 / 连审" title="速览 / 连审" :disabled="documentBatchBusy || !reviewNumbers.length"
        @click="reviewNo=reviewNo?'':(selectedBillRows[0] ? reviewNumber(selectedBillRows[0]) : reviewNumbers[0])">速览<span class="list-wide-label"> / 连审</span></AppButton>
      <AppButton title="请选择一条 BOM" v-if="isBomList" type="button" :disabled="selectedBomRows.length !== 1" @click="emit('queryBom', selectedBomRows[0])">BOM 正向/反查</AppButton>
      <label v-if="isKitAnalysisList" class="kit-shortage-filter">
        <input type="checkbox" :checked="kitOnlyShortage" data-testid="kit-only-shortage" @change="setKitOnlyShortage(($event.target as HTMLInputElement).checked)" />
        {{ kitAnalysisMode === "TASK" ? "只看净未领缺口" : "只看缺料" }}
      </label>
      <FeedbackToast :message="exportMessage" data-testid="list-export-message" />
      <FeedbackToast :message="batchMessage" data-testid="list-batch-message" />
      <div v-if="showAuditSwitch" class="audit-switch" role="group" aria-label="审核快筛">
        <button type="button" :aria-pressed="auditChoice === '全部'" @click="filterAudit('全部')">全部</button>
        <button type="button" data-testid="drafts-only" :aria-pressed="auditChoice === '待审核'" @click="filterAudit('待审核')">待审核</button>
        <button type="button" data-testid="audited-only" :aria-pressed="auditChoice === '已审核'" @click="filterAudit('已审核')">已审核</button>
      </div>
      <div class="list-toolbar-utilities">
        <span v-if="pageFilterLabels" role="status" data-testid="list-page-filter-note"
          :title="pageFilterLabels + '仅筛选本页。引出按服务端条件包含所有页。'"><span class="list-wide-label">本页筛选不影响引出</span><span class="list-short-label">仅筛本页</span></span>
        <AppButton size="sm" variant="secondary" v-if="Object.keys(columnFilters).length" type="button" title="清除列筛选" @click="clearListFilters">清除<span class="list-wide-label">列</span>筛选（{{ Object.keys(columnFilters).length }}）</AppButton>
      </div>
      <ActionBar v-if="createAction?.visible" bar-class="list-toolbar-actions list-create"
        :actions="[{ ...createAction, enabled: !documentBatchBusy && createAction.enabled }]" @action="handleListAction" />
    </div>

    <ProductBatchDialog v-if="batchProducts && isProductMasterList && canMaintainCurrentList && !masterContextSwitching"
      :rows="batchProducts" @close="batchProducts=undefined" @saved="afterProductBatch" />
    <MasterDataBatchResult
      v-if="isMasterList && masterMaintenance.receipt.value"
      :receipt="masterMaintenance.receipt.value"
      :busy="masterMaintenance.busy.value || Boolean(masterContextSwitching)"
      :can-maintain="allowedMasterAction(masterMaintenance.receipt.value.action)"
      @retry="masterMaintenance.retryFailed()"
      @continue="masterMaintenance.continuePending()"
      @verify="masterMaintenance.verifyUnknown()"
      @dismiss="masterMaintenance.dismiss()"
    />

    <div class="data-list-content" :class="{ 'has-product-category-sidebar': isProductMasterList, 'category-collapsed': categoryUI.collapsed }">
      <ProductPresetSidebar
        v-if="isProductMasterList"
        :key="listContext"
        v-model:active="activeFacet"
        :controls="categoryUI"
        :category="selectedProductCategory"
        :name="selectedProductName"
        :categories="productCategories"
        :names="names"
        :pinned="activeFacet === 'category' ? pinnedCategory : pinnedName"
        :loading="loadingProductCategories || loadingNames"
        :message="productCategoryMessage || nameMessage"
        @create="openPresetCreate"
        @toggle="categoryCollapsed = !categoryCollapsed"
        @manage="emit('openDictionary', $event)"
        @select="selectProductPreset"
      />
      <ProductPresetDialog v-if="presetCreate && categoryUI.manage" :category="presetCreate === 'category'"
        initial="" :account="session.accountSetId.value" :category-id="selectedBranch?.id"
        :parent-code="selectedBranch?.code" :current="() => Boolean(presetCreate && categoryUI.manage)"
        @close="presetCreate = undefined" @created="refreshPreset" />

      <div class="data-list-main" :inert="documentBatchBusy">
        <TableCore :loading="loading"
          :key="columnPreferenceKey()"
          kind="list"
          test-id="vxe-list-table"
          settings-id="column-settings" :external-settings="openColumnSettings"
          frame-class="vxe-wrap"
          inner-class="table-core-vxe-inner"
          table-class="vxe-table data-list-native-table"
          :footer-wrapper-attrs="listKey === 'purchase-summary-report' ? {
            class: 'purchase-summary-footer', tabindex: 0, role: 'region', 'aria-label': '采购汇总合计'
          } : undefined"
          header-wrapper-class="vxe-table--header-wrapper body--wrapper"
          body-wrapper-class="vxe-table--body-wrapper body--wrapper"
          header-row-class="vxe-header--row"
          row-class="vxe-body--row"
          :columns="listCoreColumns"
          :rows="displayedRows" :row-attrs="reviewAttrs"
          :min-width="listTableMinWidth" :fill-column="listFillColumn" :fill-last="['employee-master-list','product-master-list'].includes(listKey)"
          :row-key="rowKey"
          :cell-title="listCellTitle"
          @column-drag-start="startListColumnMouseDrag"
          @column-filter="openListColumnFilter"
          @column-resize-end="finishListColumnResize"
        >
          <template #header-cell="{ column, startResize }">
            <template v-if="column.key === '__selection'">
              <input
                :checked="allDisplayedRowsSelected"
                :disabled="documentBatchBusy || (isMasterList && masterMaintenance.busy.value)"
                type="checkbox"
                aria-label="全选列表行"
                aria-hidden="true"
                tabindex="-1"
                data-testid="list-select-all"
                @change="toggleAllDisplayedRows(($event.target as HTMLInputElement).checked)"
              />
              <span
                class="vxe-checkbox--icon"
                role="checkbox"
                aria-label="全选列表行"
                :aria-checked="allDisplayedRowsSelected"
                :aria-disabled="documentBatchBusy || (isMasterList && masterMaintenance.busy.value)"
                tabindex="0"
                data-testid="list-select-all-toggle"
                @click="toggleAllDisplayedRows(!allDisplayedRowsSelected)"
                @keydown.enter.prevent="toggleAllDisplayedRows(!allDisplayedRowsSelected)"
                @keydown.space.prevent="toggleAllDisplayedRows(!allDisplayedRowsSelected)"
              />
            </template>
            <TableCoreHeaderCell
              v-else
              :title="column.title"
              :column-key="column.key"
              :test-id="column.dragTestId"
              :filter-test-id="column.filterTestId"
              :filterable="column.key !== 'costWeight'"
              :resize-test-id="column.resizeTestId"
              :resizable="column.resizable !== false"
              :filter-active="Boolean(column.filterActive)"
              :dragging="Boolean(column.dragging)"
              :drag-over="Boolean(column.dragOver)"
              @drag-start="startListColumnMouseDrag(column, $event)"
              @filter="openListColumnFilter(column, $event)"
              @resize-start="startResize(column, $event)"
            >
              <template v-if="sortableColumn(column.key)" #extra>
                <SortButton :title="column.title" :field="column.key" :sort="reportSort"
                  @sort="sortReport(column.key)" />
              </template>
            </TableCoreHeaderCell>
          </template>
          <template #cell="{ row, column }">
            <span v-if="column.key==='billNo' && flag(priorities[priorityId(row)])" class="urgent-flag"><ControlIcon v-if="priorities[priorityId(row)]?.urgentPriority" name="urgent" />{{flag(priorities[priorityId(row)])}}</span>
            <button v-if="isKitAnalysisList && kitAnalysisMode==='PLAN' && column.key==='planNo' && co?.canWatch.value"
              type="button" class="watch-chip" :disabled="co.pending.value" @click.stop="watchGroup(String(row.id))">急产盯料</button>
            <template v-if="column.key === '__selection'">
              <input
                :checked="isRowSelected(row)"
                :disabled="documentBatchBusy || (isMasterList && masterMaintenance.busy.value)"
                type="checkbox"
                aria-hidden="true"
                tabindex="-1"
                :data-testid="`list-select-${rowKey(row)}`"
                @change="toggleRowSelection(row, ($event.target as HTMLInputElement).checked)"
              />
              <span
                class="vxe-checkbox--icon"
                role="checkbox"
                aria-label="选择列表行"
                :aria-checked="isRowSelected(row)"
                :aria-disabled="documentBatchBusy || (isMasterList && masterMaintenance.busy.value)"
                tabindex="0"
                :data-testid="`list-select-toggle-${rowKey(row)}`"
                @click="toggleRowSelection(row, !isRowSelected(row))"
                @keydown.enter.prevent="toggleRowSelection(row, !isRowSelected(row))"
                @keydown.space.prevent="toggleRowSelection(row, !isRowSelected(row))"
              />
            </template>
            <div v-else class="vxe-cell">
              <StatusBadge v-if="isOperationLogList && column.key==='status'" appearance="text"
                :status="row.success===true ? 'job.SUCCESS' : row.success===false ? 'job.FAILED' : 'doc.UNKNOWN'" />
              <select v-else-if="['production-task-form-list','production-task-list'].includes(listKey)
                  && column.key==='productCode' && Array.isArray(row.parentLines) && row.parentLines.length > 1"
                aria-label="选择母件行打开任务" @click.stop @dblclick.stop @change="openParent(row,$event)">
                <option value="">{{ row.parentLines.length }} 行 · {{ row.productCode }}</option>
                <option v-for="parent in row.parentLines" :key="parent.parentLineId" :value="parent.lineNo">
                  #{{ parent.lineNo }} · {{ parent.productCode }} {{ parent.productName }} · 计划 {{ parent.plannedQty }} · 完工 {{ parent.completedQty }}
                </option>
              </select>
              <AppButton size="xs" variant="link" v-else-if="listKey==='task-track-report' && column.key==='productCode' && row.parentLineNo"
                type="button" @click.stop="openTaskParent(row,Number(row.parentLineNo))">
                #{{ row.parentLineNo }} · {{ row.productCode }}
              </AppButton>
              <StatusBadge v-else-if="column.key === 'stockInStatus'" appearance="text" domain="inventory" :status="String(row[column.key] ?? '')" />
              <StatusBadge v-else-if="isStatusColumn(column.key)" appearance="text" :status="documentLifecycleStatusLabelForRow(row, column.key, documentListType)" />
              <AppButton size="xs" variant="link" v-else-if="listKey==='task-track-report' && column.key==='sourceScrapCompletionBillNo'
                  && row.sourceScrapCompletionBillNo && session.hasPermission(PERMISSIONS.PRODUCTION_DOCUMENT_READ)"
                  type="button" @click.stop="emit('openDocument',{type:'productIn',row:{billNo:row.sourceScrapCompletionBillNo}})">
                {{ row.sourceScrapCompletionBillNo }}
              </AppButton>
              <AppButton size="xs" variant="link"
                v-else-if="isKitAnalysisList && kitAnalysisMode === 'TASK' && column.key === 'sourceCount'"
                type="button"
                data-testid="kit-demand-sources-open"
                :aria-label="`查看需求来源，共 ${row.taskCount} 个任务、${row.sourceCount} 条用料分录`"
                @click.stop="openKitDemandSources(row)"
              >{{ row.taskCount }} 个任务 / {{ row.sourceCount }} 条</AppButton>
              <span v-else-if="isKitAnalysisList && isKitQuantityColumn(column.key)" :data-testid="`kit-quantity-${column.key}`">{{ displayField(column.key, cellValue(row, listColumnByKey(column.key))) }}</span>
              <span v-else-if="column.key==='costWeight'">{{kg(weightCards[String(row.code)]?.weights?.effectiveGrossWeightKg)}}</span>
              <AppButton size="xs" variant="link"
                v-else-if="isOperationLogList && column.key === 'operatedAt'"
                type="button"
                :data-testid="`operation-log-open-detail-${row.id}`"
                @click.stop="openOperationLogDetail(row)"
              >
                {{ cellValue(row, listColumnByKey(column.key)) }}
              </AppButton>
              <template v-else-if="column.key === 'billNo'">
              <AppButton size="xs" variant="link" v-if="isOpenableListRecord"
                type="button"
                :data-testid="`open-document-${cellValue(row, listColumnByKey(column.key))}`"
                @click.stop="reviewNo ? selectReview(row) : openDocument(row)"
              >
                {{ cellValue(row, listColumnByKey(column.key)) }}
              </AppButton>
              <span v-else>{{ displayField(column.key, cellValue(row, listColumnByKey(column.key))) }}</span>
              <BillNumberCopy :bill-no="String(cellValue(row, listColumnByKey(column.key)) ?? '')" compact />
              </template>
              <AppButton size="xs" variant="link"
                v-else-if="isOpenableMasterCodeColumn(column.key)"
                type="button"
                :data-testid="`open-master-${cellValue(row, listColumnByKey(column.key))}`"
                @click.stop="openMasterRecord(row)"
              >
                {{ cellValue(row, listColumnByKey(column.key)) }}
              </AppButton>
              <span v-else>{{ displayField(column.key, cellValue(row, listColumnByKey(column.key))) }}</span>
            </div>
          </template>
          <template #overlay>
          <AppEmpty variant="table" v-if="!loading && listState === 'ready' && pageFilterLabels && !displayedRows.length" class="list-state-panel" data-testid="list-page-empty">
            <strong>本页没有匹配的行</strong>
            <span>可翻页继续查找，或清除本页筛选。</span>
            <AppButton size="sm" variant="secondary" type="button" @click="clearPageFilters">清除本页筛选</AppButton>
          </AppEmpty>
          <AppEmpty variant="table" v-if="!loading && listState === 'empty'" class="list-state-panel" data-testid="list-empty-state">
            <AppSearchEmpty :terms="total ? [] : query.terms" @clear="queryBar?.clear()">
            <strong>{{ isKitAnalysisList ? kitEmptyState.title : "暂无数据" }}</strong>
            <span>{{ listFilters.conflict || (isKitAnalysisList ? kitEmptyState.message : "当前查询条件下没有匹配记录。") }}</span>
            </AppSearchEmpty>
          </AppEmpty>
          <AppEmpty variant="table" v-if="!loading && listState === 'forbidden'" class="list-state-panel" kind="no-permission" data-testid="list-forbidden-state">
            <strong>无权查看</strong>
            <span>{{ stateMessage }}</span>
          </AppEmpty>
          <AppEmpty variant="table" v-if="!loading && listState === 'error'" class="list-state-panel" kind="error" action-label="重试" @action="reload" data-testid="list-error-state">
            <strong>加载失败</strong>
            <span>{{ stateMessage }}</span>
          </AppEmpty>
          </template>
          <template v-if="isStockReport && reportTotals.length" #footer="{ cellStyle }">
            <tr v-for="(group, index) in reportTotals" :key="index" class="vxe-footer--row list-total-row">
              <td v-for="column in listCoreColumns" :key="column.key" :style="cellStyle(column)"
                class="vxe-footer--column" :class="`col--align-${column.align || 'left'}`">
                <div class="vxe-cell">{{ displayField(column.key, reportTotalValue(group, column.key, visibleColumns[0]?.field)) }}</div>
              </td>
            </tr>
          </template>
          <template v-else-if="!isKitAnalysisList && !isStockReport && hasListSummary" #footer="{ cellStyle }">
            <tr v-for="group in listSummaryTotals" :key="group.currency" class="vxe-footer--row list-total-row" :data-testid="listSummaryRowTestId">
              <td
                v-for="column in listCoreColumns"
                :key="column.key"
                class="vxe-footer--column"
                :class="`col--align-${column.align || 'left'}`"
                :style="cellStyle(column)"
                :data-testid="listSummaryCellTestId(column.key)"
              >
                <div class="vxe-cell">{{ displayField(column.key, listSummaryFooterValue(column.key,group)) }}</div>
              </td>
            </tr>
          </template>
        </TableCore>

        <footer class="list-pagination">
          <AppLoading v-if="loading" data-testid="list-total-loading" label="正在加载列表" />
          <span v-else-if="pageFilterLabels" data-testid="list-result-count">服务端共 {{ total }} 条，本页显示 {{ displayedRows.length }} / {{ rows.length }} 条</span>
          <span v-else data-testid="list-result-count">共 {{ total }} 条<template v-if="supportsDetailView && projectedBills">（{{ projectedBills.length }} 张）</template>，本页 {{ displayedRows.length }} 条</span>
          <span v-if="!loading && isStockReport && reportTotals.length">全量合计按币种和单位分列</span>
          <span v-if="!loading && purchaseBase">筛选后本位币 · 已知订单含税金额 {{ purchaseBase.filteredKnownBaseOrderAmount ?? '—' }}
            已知净采购含税金额 {{ displayField('amount', purchaseBase.filteredKnownBaseNetPurchaseAmount ?? '—') }}　<strong v-if="Number(purchaseBase.filteredMissingFxCount)" style="color:#a44606">缺汇率 {{ purchaseBase.filteredMissingFxCount }} 行，未计入本位币合计</strong><template v-else>缺汇率 0 行</template></span>
          <span v-if="!loading && displayedRows.length && !isStockReport && hasListSummary" data-testid="list-summary-scope">本页合计仅统计当前页</span>
          <select aria-label="每页条数" :value="query.pageSize" :disabled="documentBatchBusy" @change="changePageSize">
            <option :value="20">20条/页</option>
            <option :value="50">50条/页</option>
            <option :value="100">100条/页</option>
            <option :value="200">200条/页</option>
            <option :value="500">500条/页</option>
            <option :value="1000">1000条/页</option>
          </select>
          <PaginationBar mode="list" :current="query.page" :pages="Math.ceil(total / query.pageSize)" :busy="documentBatchBusy" @change="goPage">
            <span>第 {{ query.page }} 页</span>
          </PaginationBar>
        </footer>
      </div>
    </div>

    <ColumnSettingsDialog
      :open="columnDialogOpen"
      title="列设置"
      :columns="columnDraft"
      :allow-fixed="false"
      @cancel="columnDialogOpen = false"
      dialog-test-id="column-settings-dialog"
      ok-test-id="column-settings-ok"
      @reset="resetColumnsToDefault"
      @confirm="closeColumnSettings"
    />

    <ColumnFilterPopover
      :open="filterDialogOpen && Boolean(activeFilterColumn)"
      :operators="tableFilterOperators"
      :operator="activeFilterOperator"
      :value="activeFilterValue"
      :left="filterPopoverLeft"
      :top="filterPopoverTop"
      test-id="column-filter-dialog"
      :title="activeFilterColumn && isPageFilterField(activeFilterColumn.field) ? activeFilterColumn.title + '（仅本页）' : activeFilterColumn?.title"
      @close="filterDialogOpen = false"
      @update:operator="activeFilterOperator = $event"
      @update:value="activeFilterValue = $event"
      @apply="applyColumnFilter"
      @clear="clearColumnFilter"
    />

    <div
      v-if="columnReorder.draggingKey.value"
      class="column-drag-ghost"
      :style="{ left: `${columnReorder.dragGhostLeft.value}px`, top: `${columnReorder.dragGhostTop.value}px` }"
      data-testid="column-drag-ghost"
    >
      {{ draggingColumnTitle }}
    </div>

    <div v-if="stockAlertSettingsOpen" class="modal-mask" data-testid="stock-alert-settings-dialog">
      <div class="dialog stock-alert-settings-dialog">
        <ModalClose layer :disabled="stockAlertSettingsBusy" @close="closeStockAlertSettings" />
        <h3>安全库存设置</h3>
        <AppInlineNotice data-testid="stock-alert-readonly-hint"><span v-if="!canMaintainStockAlert">只读（无编辑权限）· 当前仅可查看按仓设置，没有库存预警维护权限。</span></AppInlineNotice>
        <form class="stock-alert-settings-form" @submit.prevent="submitStockAlertSetting">
          <fieldset :disabled="!canMaintainStockAlert || stockAlertSettingsBusy">
            <label>
              物料编码
              <AppReferenceInput kind="product" product-selection="inventory" label="预警物料" v-model="stockAlertSettingForm.productCode" :readonly="Boolean(activeStockAlertProduct)" :disabled="!canMaintainStockAlert || stockAlertSettingsBusy" data-testid="stock-alert-product-code" />
            </label>
            <label>
              仓库编码
              <AppReferenceInput kind="warehouse" label="预警仓库" v-model="stockAlertSettingForm.warehouseCode" :disabled="!canMaintainStockAlert || stockAlertSettingsBusy" data-testid="stock-alert-warehouse-code" />
            </label>
            <label>
              最低安全量
              <input v-model="stockAlertSettingForm.safetyQty" :disabled="!canMaintainStockAlert || stockAlertSettingsBusy" type="text" inputmode="decimal" data-testid="stock-alert-safety-qty" />
            </label>
            <label>
              库存上限
              <input v-model="stockAlertSettingForm.maxQty" :disabled="!canMaintainStockAlert || stockAlertSettingsBusy" type="text" inputmode="decimal" data-testid="stock-alert-max-qty" />
            </label>
          </fieldset>
          <div class="dialog-actions">
            <button type="button" :disabled="stockAlertSettingsBusy" @click="closeStockAlertSettings">关闭</button>
            <button class="primary-action" type="submit" :disabled="!canMaintainStockAlert || stockAlertSettingsBusy" :title="masterContextSwitching ? '正在切换账套' : !canMaintainStockAlert ? permissionReason(PERMISSIONS.INVENTORY_STOCK_ALERT_MANAGE) : stockAlertSettingsBusy ? '正在保存' : undefined" data-testid="stock-alert-save">保存</button>
          </div>
          <FeedbackToast :message="stockAlertSettingsMessage" :attempt="stockAlertAttempt" tone="info" />
        </form>
        <div class="stock-alert-settings-table">
          <TableCore test-id="stock-alert-settings-grid" :columns="stockAlertColumns"
            :rows="visibleStockAlertSettings" :row-key="row => row.id"
            :row-attrs="row => ({'data-testid': `stock-alert-setting-${row.productCode}-${row.warehouseCode}`})">
            <template #cell="{ row: setting, column }">
              <template v-if="column.key === 'actions'">
                  <AppButton size="xs" variant="link" type="button" v-if="canMaintainStockAlert" :disabled="stockAlertSettingsBusy" :data-testid="`stock-alert-edit-${setting.productCode}-${setting.warehouseCode}`" @click="editStockAlertSetting(setting)">编辑</AppButton>
                  <AppButton size="xs" variant="link" tone="danger" type="button" v-if="canMaintainStockAlert" :disabled="stockAlertSettingsBusy" :data-testid="`stock-alert-delete-${setting.productCode}-${setting.warehouseCode}`" @click="removeStockAlertSetting(setting.id)">删除</AppButton>
              </template>
              <span v-else>{{ setting[column.key] ?? "—" }}</span>
            </template>
          </TableCore>
        </div>
      </div>
    </div>

    <div v-if="pendingAction" ref="batchModal" class="modal-mask" data-testid="batch-confirm-dialog">
      <div class="dialog">
        <ModalClose :disabled="documentBatchBusy" @close="closePendingAction" />
        <h3>操作确认</h3>
        <template v-if="pendingAction === '删除'">
          <p>确定要删除已选中的 {{ pendingActionTargetCount }} 条数据吗？</p>
          <p v-if="isMasterList" class="danger-text">删除后无法恢复。已引用的资料请改用停用。</p>
          <p v-else class="danger-text">删除不可逆，草稿单据删除后不会再出现在普通业务列表中，编号不复用。</p>
        </template>
        <p v-else>确定要{{ pendingAction }}已选中的 {{ pendingActionTargetCount }} 条数据吗？</p>
        <label v-if="pendingActionRequiresReason" class="batch-confirm-field">
          原因
          <input :disabled="documentBatchBusy" v-model="pendingReason" maxlength="1000" data-testid="batch-action-reason" placeholder="请输入操作原因" />
        </label>
        <label v-if="pendingAction === '作废'" class="batch-confirm-field">
          当前账号
          <input :disabled="documentBatchBusy" v-model="pendingVoidUsername" data-testid="batch-void-username" placeholder="当前账号" />
        </label>
        <label v-if="pendingAction === '作废'" class="batch-confirm-field">
          密码
          <input :disabled="documentBatchBusy" v-model="pendingVoidPassword" data-testid="batch-void-password" type="password" placeholder="请输入密码确认" />
        </label>
        <p v-if="isPurchaseOrderList && ['关闭','反关闭','冻结','解冻'].includes(pendingAction)">仅更改整单状态，明细行的关闭和冻结设置将保留。</p>
        <FeedbackToast :message="pendingActionMessage" :attempt="pendingActionAttempt" tone="info" />
        <div class="dialog-actions">
          <button type="button" :disabled="documentBatchBusy" @click="closePendingAction">取消</button>
          <button class="danger-action" type="button" :disabled="documentBatchBusy" @click="submitPendingAction">确定</button>
        </div>
      </div>
    </div>

    <OperationLogDetailDrawer
      :open="operationLogDetailOpen"
      :loading="operationLogDetailLoading"
      :message="operationLogDetailMessage"
      :scope="query.scope"
      :detail="operationLogDetail"
      @close="closeOperationLogDetail"
    />
    <KitDemandSourcesDialog
      v-if="isKitAnalysisList && kitAnalysisMode === 'TASK' && kitSourceRow"
      :key="String(kitSourceRow.groupKey)"
      :source="kitSourceRow"
      :task-bill-no="kitTask"
      :context-key="masterListContext()"
      @close="closeKitDemandSources"
    />
  </StandardListPage>
</template>

<script setup lang="ts">
import { useOutputTask } from "../composables/useOutputTask.ts"
import { downloadBlob } from "../services/outputPipeline.ts"
import { documentRights } from "../app/documentPermissions"

import { permissionReason } from "../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../shared/standards/permissions/permissionCatalog.generated.ts"
import { resolveStatus } from "../shared/standards/status/statusRegistry";
import StatusBadge from "./ui/StatusBadge.vue"
import AppLoading from "./ui/AppLoading.vue"
import AppEmpty from "./ui/AppEmpty.vue"
import { appFeedback } from "./ui/useAppFeedback.ts";
import AppInlineNotice from "./ui/AppInlineNotice.vue"
import AppReferenceInput from "./ui/AppReferenceInput.vue";
import ControlIcon from "./ui/ControlIcon.vue";
import { activeAuditChoice, selectAuditChoice, type AuditChoice } from "./list/auditQuickFilter";
import SortButton from "./table/SortButton.vue";
import FeedbackToast from "./FeedbackToast.vue";
import { documentLifecycleStatusLabelForRow, deliveryDetailHint } from "../app/documentLifecyclePolicy";
import {inject as injectCo} from "vue";
import {collaborationKey,flag,type Priority} from "../modules/collaboration/collaboration";
const co=injectCo(collaborationKey,null);
import { readPreference } from "../app/storageMigration";
import {failedBills} from "../modules/workspace/assist";
import ReviewDrawer from "../modules/workspace/ReviewDrawer.vue";
import BillNumberCopy from "./BillNumberCopy.vue";
import { parseTradeListJson } from "../services/tradeJson";
import { tabSessions, useTabStore } from "../stores/tabs";
import { runListWrite } from "../modules/shell/useShellSession";
import { onDocumentMutated, emitDocumentMutated, type DocumentMutation } from "../modules/workspace/workspaceEvents";
import { computed, nextTick, onBeforeUnmount, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { columnScope } from "./table/columnScope";
import ColumnFilterPopover from "./table/ColumnFilterPopover.vue";
import ColumnSettingsDialog from "./table/ColumnSettingsDialog.vue";
import AppButton from "./ui/AppButton.vue";
import ActionBar from "./ActionBar.vue";
import { defineAction, type ActionBarItem } from "./actions/actionRegistry";
import TableCore, { type TableCoreColumn } from "./table/TableCore.vue";
import TableCoreHeaderCell from "./table/TableCoreHeaderCell.vue";
import { matchesColumnFilter, tableFilterOperators, type TableColumnFilter } from "./table/useColumnFilters";
import { useListColumnFilters } from "./table/useListColumnFilters";
import { useColumnReorder } from "./table/useColumnReorder";
import {
  deleteListPreset,
  deleteStockAlertSetting,
  exportListRows,
  fetchOperationLogDetail,
  fetchListPresets,
  fetchListRows,
  fetchStockAlertSettings,
  saveListPreset,
  saveStockAlertSetting,
  type StockAlertSetting,
  type ListFilterPreset,
  type OperationLogDetail
} from "../services/listApi";
import { useReadChannel } from "../modules/master-data/useReadChannel";
import {modalLayer} from "../modules/workspace/overlayStack";
import { previewDocument, purchaseBatch, auditDocument, deleteDocument, lifecycleDocument, reverseDocument, voidDocumentHardened, type DocumentType } from "../services/documentApi";
import { setBomEnabled } from "../services/productionApi";
import {
  isAuditedBillStatus,
  isDraftBillStatus,
  lifecyclePolicyFor
} from "../app/documentLifecyclePolicy";
import { useMasterDataMaintenance } from "../modules/master-data/useMasterDataMaintenance";
import { isMasterDataAudited, isSavedMasterDraft } from "../modules/master-data/auditedMaintenance";
import { masterDataImportListKeys } from "../modules/master-data/import/importRegistry";
import OrderTracking from "../modules/purchase/OrderTracking.vue";
import { useSessionStore } from "../stores/session";
import { hasDocumentPermission, type DocumentPermissionAction } from "../app/documentPermissions";
import { listColumnDefaults, useDataListDefinition, type KitAnalysisMode, type ListColumn, type OpenableDocumentType } from "./list/useDataListDefinition";
import {
  isValidColumnPreference as isValidStoredColumnPreference,
  loadColumnPreferences as loadStoredColumnPreferences,
  mergeSavedColumnsWithDefaults,
  normalizeListColumns,
  saveColumnPreferences as saveStoredColumnPreferences
} from "./list/useDataListColumnPreferences";
import { useDataListSelection } from "./list/useDataListSelection";
import { displayField } from "../modules/shell/formatters";
import { readWithin } from "../services/readWithin";
import { auditLabels, planSources, stockInStatuses, labelFor, closeStatusLabels, masterStatusLabels, wireFilterValue, wireStatusFilter } from "./list/displayLabels";
import { cellValue, reportTotalValue, useDataListSummary } from "./list/useDataListSummary";
import StandardListPage from "./StandardListPage.vue";
import { projectBills, sequenceForOpen } from "./list/recordProjection";
import { presetSearch } from "./ui/searchTerms";
import AppSearchEmpty from "./ui/AppSearchEmpty.vue";
import ListQueryBar from "./list/ListQueryBar.vue";
import { categoryControls, type MaterialDictionary, type ProductFilters } from "../modules/master-data/materialNavigation";
import ProductBatchDialog from "../modules/master-data/product/ProductBatchDialog.vue";
import ProductPresetDialog from "../modules/master-data/product/ProductPresetDialog.vue";
import ProductPresetSidebar from "./ProductPresetSidebar.vue";
import { useProductNameFacet } from "./useProductNameFacet";
import { pendingTodoColumnFilters, type PendingTodoContext } from "../modules/shell/homePendingTodos";
import MasterDataBatchResult from "../modules/master-data/MasterDataBatchResult.vue";
import type { StockAlertProductContext } from "../modules/inventory/stock-alert/definition";
import { useProductCategoryFacet } from "./useProductCategoryFacet";
import OperationLogDetailDrawer from "../modules/system/operation-log/OperationLogDetailDrawer.vue";
import KitDemandSourcesDialog from "../modules/production/kit-analysis/KitDemandSourcesDialog.vue";

const props = defineProps<{
  listKey: string;
  refreshRevision?: number;
  savedProductFilters?: ProductFilters;
  locked?: boolean;
  lockedObjectId?: string;
  stockAlertProduct?: StockAlertProductContext | null;
  pendingTodo?: PendingTodoContext | null;
  masterContextSwitching?: boolean;
}>();
const emit = defineEmits<{
  clearPendingTodo: [];
  clearStockAlertProduct: [];
  queryBom: [row: Record<string, unknown>];
  openDictionary: [id: MaterialDictionary];
  productFilters: [filters: ProductFilters];
  pushDownSalesOut: [row: Record<string, unknown>];
  pushDownPurchaseIn: [row: Record<string, unknown>, notify?: (text:string)=>void];
  openDocument: [payload: { type: OpenableDocumentType; row: Record<string, unknown> }];
  createDocument: [payload: { type: OpenableDocumentType }];
  createListRecord: [payload: { listKey: string; row?: Record<string, unknown>; mode?: "copy" }];
  createMasterData: [payload: { listKey: string }];
  viewMasterData: [payload: { listKey: string; row: Record<string, unknown> }];
  editMasterData: [payload: { listKey: string; row: Record<string, unknown> }];
  copyMasterData: [payload: { listKey: string; row: Record<string, unknown> }];
  openMasterDataImport: [payload: { listKey: string }];
}>();

const activePendingTodo = computed(() => ["purchase-order-form-list", "sales-order-form-list", "production-task-list", "production-task-form-list"].includes(props.listKey) ? props.pendingTodo ?? null : null);

const loading = ref(true);
const refreshingEmpty = ref(false);
let lastEmptyQuery: string | undefined;
const listState = ref<"ready" | "empty" | "error" | "forbidden">("ready");
const stateMessage = ref("");
let documentContextRevision = 0;
let listUnmounted = false;
let pendingDocumentContext = "";
let reloadSerial = 0;
const outputTask = useOutputTask();
let exportSerial = 0;
const exporting = ref(false);
let exportController: AbortController | undefined;
function cancelExport() {
  exportSerial++;
  exportController?.abort();
  exportController = undefined;
  exporting.value = false;
}
onBeforeUnmount(cancelExport);
let operationLogDetailSerial = 0;
let rowsQuery:AbortController | undefined;
let logDetailQuery:AbortController | undefined;
const filtersExpanded = ref(false);
const columnDraft = ref<ListColumn[]>([]);
const stockAlertColumns: TableCoreColumn[] = [
  { key: "productCode", title: "物料编码", width: 145 },
  { key: "productName", title: "物料名称", width: 165 },
  { key: "spec", title: "规格型号", width: 145 },
  { key: "warehouseName", title: "仓库", width: 130 },
  { key: "safetyQty", title: "最低安全量", width: 120, align: "right" },
  { key: "maxQty", title: "库存上限", width: 110, align: "right" },
  { key: "actions", title: "操作", width: 124, auxiliary: true }
];
const columnDialogOpen = ref(false);
const selectedProductCategory = ref("");
const selectedProductName = ref("");
const activeFacet = ref<"category" | "name">("category");
const documentBatchBusy = ref(false);
let batchSerial = 0;
let batchController: AbortController | undefined;
function invalidateBatch() {
  batchSerial++;
  batchController?.abort();
  batchController = undefined;
  documentBatchBusy.value = false;
  if (pendingAction.value && !isMasterList.value) closePendingAction();
}
const pendingAction = ref("");
const batchModal=ref<HTMLElement>();
watch(batchModal,(el,_,cleanup)=>{if(el) cleanup(modalLayer(el,closePendingAction));},{flush:"post"});
const pendingReason = ref("");
const pendingVoidUsername = ref("");
const pendingVoidPassword = ref("");
const pendingActionMessage = ref("");
const pendingActionAttempt = ref(0);
const batchMessage = ref("");
const rows = ref<Record<string, unknown>[]>([]);
const total = ref(0);
const exportMessage = ref("");
const presetMessage = ref("");
const presetName = ref("");
const selectedPresetId = ref("");
const operationLogPresets = ref<ListFilterPreset[]>([]);
let operationLogPresetLoadSerial = 0;
let operationLogQueryRevision = 0;
const operationLogDetailOpen = ref(false);
const operationLogDetailLoading = ref(false);
const operationLogDetailMessage = ref("");
const operationLogDetail = ref<OperationLogDetail | null>(null);
const stockAlertSettings = ref<StockAlertSetting[]>([]);
const stockAlertSettingsBusy = ref(false);
const stockAlertRead = useReadChannel(15_000);
const activeStockAlertProduct = computed(() => props.listKey === "stock-alert-list" ? props.stockAlertProduct ?? null : null);
const visibleStockAlertSettings = computed(() => activeStockAlertProduct.value
  ? stockAlertSettings.value.filter((setting) => setting.productCode === activeStockAlertProduct.value?.productCode)
  : stockAlertSettings.value);
const stockAlertSettingsOpen = ref(false);
const stockAlertSettingsMessage = ref("");
const stockAlertAttempt = ref(0);
const editingAlert = ref<StockAlertSetting>();
const stockAlertSettingForm = reactive({
  productCode: "",
  warehouseCode: "",
  safetyQty: "",
  maxQty: ""
});
const columnFilterSnapshots = reactive<Record<string, Record<string, TableColumnFilter>>>({});
const columnPreferenceVersion = "v3";
const isStockReport = computed(() => ["purchase-summary-report", "inventory-query-list", "stock-alert-list"].includes(props.listKey));
const reportTotals = ref<Record<string, string | number>[]>([]);
const purchaseBase=computed(()=>reportTotals.value.find(g=>g.filteredMissingFxCount!=null));
const appliedReport = ref<import("../services/listApi").ListQuery | null>(null);
const purchaseFilterCount = computed(() =>
  Object.keys(appliedReport.value?.columnFilters ?? {}).length + (appliedReport.value?.terms?.length || Number(!!appliedReport.value?.keyword)));
const reportSort = ref<{ sortField?: string; sortOrder?: "asc" | "desc" }>({});
let committedKeyword = "";

// Shared by the sales order header and detail adapters. Do not sort unsupported columns locally.
const salesOrderSortFields = new Set(["billNo", "currency", "customerCode", "customer", "billDate", "status",
  "planDeliveryDate", "qty", "shippedQty", "remainingQty", "amount", "priceTaxTotal"]);
function sortableColumn(field: string) {
  if (props.listKey === "sales-order-form-list") return salesOrderSortFields.has(field);
  return isStockReport.value || (isKitAnalysisList.value && ["requiredQty", "availableQty", "shortageQty"].includes(field));
}

function listSortParams(listKey: string, analysisMode?: KitAnalysisMode) {
  if (analysisMode) return { analysisMode, ...reportSort.value };
  return listKey === "sales-order-form-list" ? reportSort.value : {};
}

function sortReport(field: string) {
  if (documentBatchBusy.value) return;
  reportSort.value = {
    sortField: field,
    sortOrder: reportSort.value.sortField === field && reportSort.value.sortOrder === "asc" ? "desc" : "asc"
  };
  reloadFromFirstPage();
}

function reloadFromFirstPage() {
  if (documentBatchBusy.value) return;
  query.page = 1;
  void reload();
}

const query = reactive({
  keyword: "",
  terms: [] as string[],
  status: defaultListStatus(),
  page: 1,
  pageSize: 200,
  module: "",
  action: "",
  operator: "",
  targetType: "",
  actorType: "",
  scope: "current" as "current" | "platform" | "historical",
  dateFrom: "",
  dateTo: ""
});
const {
  columnFilters,
  activeFilterColumn,
  filterDialogOpen,
  activeFilterOperator,
  activeFilterValue,
  filterPopoverLeft,
  filterPopoverTop,
  openColumnFilter,
  applyColumnFilter: commitColumnFilter,
  clearColumnFilter,
  snapshotColumnFilters,
  replaceColumnFilters,
  isFilterActive
} = useListColumnFilters<ListColumn>(afterColumnFilterChange);
const isKitAnalysisList = computed(() => props.listKey === "kit-analysis-list");
const session = useSessionStore();
const kitTask = ref("");
const kitInput = ref("");
const trackingModes = { all:"全部",awaitingIssue:"待领料",lossMissing:"损耗缺料",awaitingReplenish:"终废待补",sourceKind:"补产单" };
const trackingMode = ref<keyof typeof trackingModes>("all");
const kitAnalysisMode = ref<KitAnalysisMode>("TASK");
const kitSourceRow = ref<Record<string, unknown> | null>(null);
const kitOnlyShortage = computed(() => columnFilters.status?.operator === "等于" && columnFilters.status.value === "缺料");
const kitEmptyState = computed(() => {
  if (kitOnlyShortage.value) return { title: "当前条件下无缺料项", message: "可取消缺料筛选查看全部需求。" };
  if (query.terms.length || query.keyword.trim() || Object.keys(columnFilters).length || (kitAnalysisMode.value === "TASK" && Boolean(kitTask.value))) return { title: "当前条件下无匹配需求", message: "请调整查询条件，或重置后查看。" };
  return kitAnalysisMode.value === "TASK"
    ? { title: "暂无执行中任务用料", message: "仅统计已审核且未关闭、未冻结的任务及用料行。可切换到计划总需求估算。" }
    : { title: "暂无已审核计划需求", message: "已审核计划的用料需求会显示在这里。" };
});
const { billDefinition, definition, detailColumnsForList } = useDataListDefinition(() => props.listKey, () => kitAnalysisMode.value, () => session.hasPermission(PERMISSIONS.PRODUCTION_DOCUMENT_READ));
// The material scrap API accepts these fields for display/sorting, but rejects them as filters.
const scrapPageFields = new Set(["scrapQty", "reissueQty", "lineNo", "issueQty", "availableScrapQty"]);
// Other detail views derive this value in cellValue; server filters there see an empty field.
const listsWithTaxInclusivePrice = new Set(["sales-order-form-list", "purchase-order-form-list", "sales-return-form-list"]);
function isPageFilterField(field: string) {
  if (field === "taxInclusiveUnitPrice" && isDetailView.value) return !listsWithTaxInclusivePrice.has(props.listKey);
  return props.listKey === "material-scrap-form-list" && scrapPageFields.has(field);
}
const columns = ref<ListColumn[]>([]);
const batchProducts=ref<Record<string,unknown>[]>();
function afterProductBatch() {
  masterMaintenance.clearSelection();
  void reload();
}
watch(() => [props.listKey,session.accountSetId.value,session.masterDataSessionKey.value,session.hasPermission(PERMISSIONS.MASTER_PRODUCT_WRITE),props.masterContextSwitching],()=>{ batchProducts.value=undefined; },{flush:"sync"});
const isProductMasterList = computed(() => props.listKey === "product-master-list");
const isBomList = computed(() => props.listKey === "bom-list");
const isDetailView = ref(false);
const queryBar = ref<InstanceType<typeof ListQueryBar>>();
const projectedBills = ref<string[]>();
const setSequence = injectCo<(type:string, bills:string[])=>void>("setRecordSequence");
let projectionRequest: AbortController | undefined;
onBeforeUnmount(() => projectionRequest?.abort());
function filterLabels(field:string):Record<string,string> | undefined {
  if (field === "closeStatusLabel") return closeStatusLabels;
  if ((isMasterList.value || isBomList.value) && field === "status") return masterStatusLabels;
  if ((isMasterList.value || isBomList.value || ["production-task-form-list","sales-order-form-list"].includes(props.listKey)) && field === "auditStatus") return { 未审核: "草稿", 已审核: "已审核" };
  if (isOperationLogList.value && Object.hasOwn(auditLabels,field)) return auditLabels[field as keyof typeof auditLabels];
  if (props.listKey==="production-plan-list" && field==="sourceType") return planSources;
  if (props.listKey==="material-scrap-form-list" && field==="stockInStatus") return stockInStatuses;
}
function filterText(field:string, value:string) {
  const labels = filterLabels(field);
  return labels && value ? labelFor(labels,value,/^[A-Za-z_][A-Za-z0-9_-]*$/.test(value) ? "未知选项待核对" : value) : value;
}
function applyColumnFilter() {
  const field = activeFilterColumn.value?.field;
  const labels = field && filterLabels(field);
  if (field && labels) {
    const value = activeFilterValue.value.trim();
    const original = columnFilters[field]?.value;
    // Keep the original wire value when an unrecognised saved option is left untouched.
    activeFilterValue.value = original && filterText(field, original) === value
      ? original : wireFilterValue(labels, value);
  }
  commitColumnFilter();
}
const listFilters = computed(() => {
  const request = snapshotColumnFilters();
  // Presets can predate the current labels. Both search and export consume this snapshot.
  for (const field of ["status", "closeStatusLabel", "auditStatus"]) {
    if (!request[field]) continue;
    const labels = filterLabels(field);
    if (!labels) continue;
    const mapped = wireStatusFilter(field,request[field],labels,props.listKey === "sales-order-form-list");
    if (mapped.field !== field) delete request[field];
    request[mapped.field] = mapped.filter;
  }
  const page = Object.entries(request).filter(([field]) => isPageFilterField(field));
  for (const [field] of page) delete request[field];
  const required: Record<string, TableColumnFilter> = {};
  if (activePendingTodo.value) Object.assign(required, pendingTodoColumnFilters());
  if (activeStockAlertProduct.value) required.productCode = { operator: "等于", value: activeStockAlertProduct.value.productCode };
  if (isProductMasterList.value && selectedProductName.value) required.name = { operator: "等于", value: selectedProductName.value };
  if (isProductMasterList.value && selectedProductCategory.value) {
    if (selectedBranch.value) required.categoryTreeId = {operator:"等于",value:selectedBranch.value.id};
    else required.category = {operator:"等于",value:selectedProductCategory.value};
  }
  if (isBomList.value && query.status) required.status = { operator: "等于", value: query.status };
  // A request can carry only one operator per field. Intersect user filters with mandatory equalities first.
  const conflict = Object.entries(required).find(([field, filter]) => request[field] && !matchesColumnFilter(filter.value, request[field]));
  return {
    request: { ...request, ...required },
    page,
    conflict: conflict ? `当前范围与“${listColumnByKey(conflict[0]).title}”列筛选不匹配，请调整筛选条件。` : ""
  };
});
function productionFilters() {
  const required: Record<string, TableColumnFilter> = {};
  if (isKitAnalysisList.value && kitAnalysisMode.value==="TASK" && kitTask.value)
    required.taskBillNo={operator:"等于",value:kitTask.value};
  if (props.listKey==="task-track-report" && trackingMode.value!=="all")
    required[trackingMode.value]={operator:"等于",value:trackingMode.value==="sourceKind"?"SCRAP_REPLENISH":"是"};
  return required;
}

const pageFilterLabels = computed(() => listFilters.value.page.map(([field]) => listColumnByKey(field).title).join("、"));
const displayedRows = computed(() => {
  const filters = listFilters.value.page;
  return filters.length ? rows.value.filter(row =>
    filters.every(([field, filter]) => matchesColumnFilter(String(cellValue(row, listColumnByKey(field))), filter))
  ) : rows.value;
});
let watchGeneration=0;
function cancelGroup(){
  watchGeneration++;
  if(co)co.candidates.value=[];
}
function watchGroup(id:string){
  const generation=watchGeneration;
  void co?.group(id,()=>generation===watchGeneration && isKitAnalysisList.value && kitAnalysisMode.value==="PLAN");
}
const priorities=ref<Record<string,Priority>>({});
// 委外入库明细行使用 “单据 UUID-行号”，采购明细单独返回 documentId。
function priorityId(row:Record<string,unknown>){
  const id=String(row.documentId??row.id);
  return props.listKey==="outsourcing-receipt-list" ? id.replace(/^([a-f0-9-]{36})-\d+$/i,"$1") : id;
}
const priorityLists:Record<string,string>={
  "purchase-order-form-list":"purchase-order","purchase-order-list":"purchase-order",
  "purchase-in-list":"purchase-in","purchase-in-form-list":"purchase-in",
  "outsourcing-work-order-list":"outsourcing-work-order","outsourcing-receipt-list":"outsourcing-receipt"
};
const {
  selectedRows,
  allDisplayedRowsSelected,
  rowKey,
  isRowSelected,
  toggleRowSelection: updateRowSelection,
  toggleAllDisplayedRows: updateAllDisplayedRows
} = useDataListSelection(displayedRows);
const canCopyMasterRecord = computed(() => props.listKey === "product-master-list");
const canCopyCurrentRecord = computed(() => canCopyMasterRecord.value || isBomList.value);
const isSalesOrderList = computed(() => props.listKey === "sales-order-form-list");
const isPurchaseOrderList = computed(() => props.listKey === "purchase-order-form-list");
const isOperationLogList = computed(() => props.listKey === "operation-log-list");
const canViewOperationLogPlatformScopes = computed(() =>
  session.isPlatformAdmin.value
    && session.hasPermission(PERMISSIONS.SYSTEM_AUDIT_LOG_VIEW)
    && session.hasPermission(PERMISSIONS.SYSTEM_ACCOUNT_SET_MANAGE)
);
const isStockAlertList = computed(() => props.listKey === "stock-alert-list");
const isInventoryList = computed(() => isStockAlertList.value || props.listKey === "inventory-query-list");
const auditPermissionByListKey: Partial<Record<string, string>> = {
  "production-plan-list": PERMISSIONS.PRODUCTION_TASK_AUDIT,
  "production-task-form-list": PERMISSIONS.PRODUCTION_TASK_AUDIT,
  "sales-quote-form-list": PERMISSIONS.SALES_ORDER_AUDIT,
  "sales-order-form-list": PERMISSIONS.SALES_ORDER_AUDIT,
  "delivery-notice-form-list": PERMISSIONS.SALES_OUT_AUDIT,
  "sales-out-list": PERMISSIONS.SALES_OUT_AUDIT,
  "sales-out-form-list": PERMISSIONS.SALES_OUT_AUDIT,
  "sales-return-form-list": PERMISSIONS.SALES_OUT_AUDIT,
  "purchase-requisition-list": PERMISSIONS.PURCHASE_ORDER_AUDIT,
  "purchase-order-form-list": PERMISSIONS.PURCHASE_ORDER_AUDIT,
  "purchase-in-list": PERMISSIONS.PURCHASE_IN_AUDIT,
  "purchase-in-form-list": PERMISSIONS.PURCHASE_IN_AUDIT,
  "purchase-return-form-list": PERMISSIONS.PURCHASE_RETURN_AUDIT,
  "material-issue-form-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "material-return-form-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "material-scrap-form-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "product-in-form-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "other-in-form-list": PERMISSIONS.INVENTORY_OTHER_STOCK_IN_AUDIT,
  "other-out-form-list": PERMISSIONS.INVENTORY_OTHER_STOCK_OUT_AUDIT,
  "stock-transfer-form-list": PERMISSIONS.INVENTORY_STOCK_TRANSFER_AUDIT,
  "stock-count-form-list": PERMISSIONS.INVENTORY_STOCK_COUNT_AUDIT,
  "stock-count-gain-form-list": PERMISSIONS.INVENTORY_STOCK_COUNT_GAIN_AUDIT,
  "stock-count-loss-form-list": PERMISSIONS.INVENTORY_STOCK_COUNT_LOSS_AUDIT,
};
const documentPermissionTypeByListKey: Readonly<Record<string, string>> = {
  "sales-quote-form-list": "salesQuote",
  "sales-order-form-list": "salesOrder",
  "delivery-notice-form-list": "deliveryNotice",
  "sales-out-list": "salesOut",
  "sales-out-form-list": "salesOut",
  "sales-return-form-list": "salesReturn",
  "purchase-requisition-list": "purchaseRequisition",
  "purchase-order-form-list": "purchaseOrder",
  "purchase-in-list": "purchaseIn",
  "purchase-in-form-list": "purchaseIn",
  "purchase-return-list": "purchaseReturn",
  "purchase-return-form-list": "purchaseReturn",
  "production-plan-list": "productionPlan",
  "production-task-form-list": "productionTask",
  "material-issue-form-list": "materialIssue",
  "material-return-form-list": "materialReturn",
  "material-scrap-form-list": "materialScrap",
  "product-in-form-list": "productIn",
  "other-in-form-list": "otherStockIn",
  "other-out-form-list": "otherStockOut",
  "stock-transfer-form-list": "stockTransfer",
  "stock-count-form-list": "stockCount",
  "stock-count-gain-form-list": "stockCountGain",
  "stock-count-loss-form-list": "stockCountLoss",
  "outsourcing-work-order-list": "outsourcingWorkOrder",
  "outsourcing-issue-list": "outsourcingIssue",
  "outsourcing-receipt-list": "outsourcingIn",
  "outsourcing-return-list": "outsourcingReturn",
  "outsourcing-scrap-list": "outsourcingScrap",
};
function hasListDocumentAction(action: DocumentPermissionAction) {
  const type = documentPermissionTypeByListKey[props.listKey];
  return Boolean(type) && hasDocumentPermission(session.hasPermission, type, action);
}
const readOnlyDocumentListTypes: Readonly<Record<string, string>> = {
  "purchase-summary-report": "purchaseOrder",
  "kit-analysis-list": "productionTask",
  "task-track-report": "productionTask"
};
const canReadCurrentList = computed(() => {
  if (isOperationLogList.value) return query.scope === "current"
    ? session.hasPermission(PERMISSIONS.SYSTEM_AUDIT_LOG_VIEW) : canViewOperationLogPlatformScopes.value;
  if (["role-list", "user-role-list"].includes(props.listKey)) return session.hasPermission(PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE);
  if (props.listKey === "purchase-order-tracking") return session.hasPermission(PERMISSIONS.PURCHASE_ORDER_READ);
  if (props.listKey === "product-master-list") return session.hasPermission(PERMISSIONS.MASTER_PRODUCT_READ);
  if (props.listKey === "employee-master-list" && session.hasPermission(PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE)) return true;
  if (maintainPermissionByListKey[props.listKey] === PERMISSIONS.MASTER_DATA_MANAGE) return session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE);
  if (isInventoryList.value) return session.hasPermission(PERMISSIONS.INVENTORY_STOCK_VIEW);
  if (props.listKey === "bom-list") return session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE);
  const reportType = readOnlyDocumentListTypes[props.listKey];
  if (reportType) return hasDocumentPermission(session.hasPermission, reportType, "read");
  return hasListDocumentAction("read");
});
const maintainPermissionByListKey: Partial<Record<string, string>> = {
  "product-master-list": PERMISSIONS.MASTER_PRODUCT_WRITE,
  "product-name-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "product-category-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "unit-master-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "customer-master-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "supplier-master-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "warehouse-master-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "production-department-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "employee-master-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "financial-account-master-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "bom-list": PERMISSIONS.MASTER_DATA_MANAGE,
  "production-plan-list": PERMISSIONS.PRODUCTION_TASK_AUDIT,
  "production-task-form-list": PERMISSIONS.PRODUCTION_TASK_AUDIT,
  "outsourcing-work-order-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "outsourcing-issue-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "outsourcing-receipt-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "outsourcing-return-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "outsourcing-scrap-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "sales-quote-form-list": PERMISSIONS.SALES_ORDER_AUDIT,
  "sales-order-form-list": PERMISSIONS.SALES_ORDER_AUDIT,
  "delivery-notice-form-list": PERMISSIONS.SALES_OUT_AUDIT,
  "sales-out-list": PERMISSIONS.SALES_OUT_AUDIT,
  "sales-out-form-list": PERMISSIONS.SALES_OUT_AUDIT,
  "sales-return-form-list": PERMISSIONS.SALES_OUT_AUDIT,
  "purchase-order-form-list": PERMISSIONS.PURCHASE_ORDER_AUDIT,
  "purchase-in-list": PERMISSIONS.PURCHASE_IN_AUDIT,
  "purchase-in-form-list": PERMISSIONS.PURCHASE_IN_AUDIT,
  "purchase-return-form-list": PERMISSIONS.PURCHASE_RETURN_AUDIT,
  "material-issue-form-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "material-return-form-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "material-scrap-form-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "product-in-form-list": PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
  "other-in-form-list": PERMISSIONS.INVENTORY_OTHER_STOCK_IN_AUDIT,
  "other-out-form-list": PERMISSIONS.INVENTORY_OTHER_STOCK_OUT_AUDIT,
  "stock-transfer-form-list": PERMISSIONS.INVENTORY_STOCK_TRANSFER_AUDIT,
  "stock-count-form-list": PERMISSIONS.INVENTORY_STOCK_COUNT_AUDIT,
  "stock-count-gain-form-list": PERMISSIONS.INVENTORY_STOCK_COUNT_GAIN_AUDIT,
  "stock-count-loss-form-list": PERMISSIONS.INVENTORY_STOCK_COUNT_LOSS_AUDIT,
  "stock-alert-list": PERMISSIONS.INVENTORY_STOCK_ALERT_MANAGE
};
const canAuditCurrentList = computed(() => {
  const permission = auditPermissionByListKey[props.listKey];
  return Boolean(permission) && hasListDocumentAction("audit");
});
const canMaintainCurrentList = computed(() => {
  if (documentPermissionTypeByListKey[props.listKey]) return hasListDocumentAction("create");
  const permission = maintainPermissionByListKey[props.listKey];
  return Boolean(permission) && session.hasPermission(permission);
});
function allowedMasterAction(action: string) {
  if (!canReadCurrentList.value) return false;
  if (props.listKey !== "product-master-list") return canMaintainCurrentList.value;
  if (action === "audit" || action === "reverse") return session.hasPermission(PERMISSIONS.MASTER_PRODUCT_AUDIT);
  if (action === "delete") return session.hasPermission(PERMISSIONS.MASTER_PRODUCT_DELETE);
  return canMaintainCurrentList.value;
}
const categoryCollapsed = ref(false);
const categoryUI = computed(() => categoryControls(isProductMasterList.value,
  session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE) && !props.masterContextSwitching, categoryCollapsed.value));
const masterMaintenance = useMasterDataMaintenance(
  computed(() => props.listKey), rows, selectedRows, reload, canMaintainCurrentList,
  computed(() => session.masterDataSessionKey.value),
  computed(() => session.accountSetId.value || session.accountSetCode.value),
  computed(() => Boolean(props.masterContextSwitching)), allowedMasterAction
);
const isMasterList = masterMaintenance.isMasterList;
const usesSparseMasterPatch = masterMaintenance.usesSparsePatch;
const canDeleteMaster = masterMaintenance.canDelete;
const supportsMasterDataImport = computed(() => masterDataImportListKeys.has(props.listKey));
const canMaintainStockAlert = computed(() => isStockAlertList.value && canReadCurrentList.value
  && !props.masterContextSwitching && session.hasPermission(PERMISSIONS.INVENTORY_STOCK_ALERT_MANAGE));
const supportsCreateCurrentList = computed(() => !isStockAlertList.value && (isMasterList.value || Boolean(openableDocumentType.value) || canCreateListRecord(props.listKey)));
const supportsAuditCurrentList = computed(() => !isStockAlertList.value && Boolean(auditPermissionByListKey[props.listKey]));
const documentOpenTypeByListKey: Partial<Record<string, OpenableDocumentType>> = {
  "sales-quote-form-list": "salesQuote",
  "sales-order-form-list": "salesOrder",
  "delivery-notice-form-list": "deliveryNotice",
  "sales-out-list": "salesOut",
  "sales-out-form-list": "salesOut",
  "sales-return-form-list": "salesReturn",
  "purchase-order-form-list": "purchaseOrder",
  "purchase-in-list": "purchaseIn",
  "purchase-in-form-list": "purchaseIn",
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
const openableDocumentType = computed(() => documentOpenTypeByListKey[props.listKey] ?? null);
const isOpenableDocumentList = computed(() => Boolean(openableDocumentType.value));
const isOpenableListRecord = computed(() => isOpenableDocumentList.value || canOpenListRecord(props.listKey));
const supportsDetailView = computed(() => isOpenableDocumentList.value);
const currentLifecyclePolicy = computed(() => {
  const type = documentActionTypeByListKey[props.listKey];
  return lifecyclePolicyFor(type === "productionPlan" ? null : type ?? null);
});
const isReverseableDocumentList = computed(() => Boolean(documentActionTypeByListKey[props.listKey]));
const isLifecycleDocumentList = computed(() => Boolean(currentLifecyclePolicy.value));
const supportsBatchAudit = computed(() => Boolean(documentActionTypeByListKey[props.listKey]) && supportsAuditCurrentList.value);
const supportsBatchDelete = computed(() => {
  const type = documentActionTypeByListKey[props.listKey];
  return Boolean(type && type !== "productionPlan" && deleteSupportedDocumentTypes.has(type));
});
const supportsBatchCloseFreeze = computed(() => Boolean(isLifecycleDocumentList.value && currentLifecyclePolicy.value?.closeFreezeAllowed));
const selectedBillRows = computed(() => selectedRows.value.filter((row) => String(row.billNo ?? "").trim()));
const selectedUniqueBillRows = computed(() => {
  const seen = new Set<string>();
  return selectedBillRows.value.filter((row) => {
    const billNo = String(row.billNo ?? "").trim();
    const key = String(row.documentId ?? billNo);
    if (!billNo || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
});
const canOperateLifecycle = computed(() => hasListDocumentAction("audit") && selectedBillRows.value.length > 0 && !selectedContainsLockedRow.value);
const canBatchAudit = computed(() => supportsBatchAudit.value && canAuditCurrentList.value && selectedBillRows.value.length > 0 && !selectedContainsLockedRow.value && selectedBillRows.value.every(isDraftBillStatus));
const canBatchClose = computed(() => supportsBatchCloseFreeze.value && canOperateLifecycle.value && selectedBillRows.value.every((row) => isAuditedRow(row) && row.closeStatus !== "CLOSED" && row.frozenStatus !== "FROZEN"));
const canUncloseSelectedRow = (row: Record<string, unknown>) => {
  if (!isAuditedRow(row) || row.closeStatus !== "CLOSED") {
    return false;
  }
  return props.listKey !== "sales-order-form-list" || row.closeMode === "MANUAL";
};
const canBatchUnclose = computed(() => supportsBatchCloseFreeze.value && canOperateLifecycle.value && selectedBillRows.value.every(canUncloseSelectedRow));
const canBatchFreeze = computed(() => supportsBatchCloseFreeze.value && canOperateLifecycle.value && selectedBillRows.value.every((row) => isAuditedRow(row) && row.frozenStatus !== "FROZEN" && row.closeStatus !== "CLOSED"));
const canBatchUnfreeze = computed(() => supportsBatchCloseFreeze.value && canOperateLifecycle.value && selectedBillRows.value.every((row) => isAuditedRow(row) && row.frozenStatus === "FROZEN"));
const canOperateDeletion = computed(() => hasListDocumentAction("delete") && selectedBillRows.value.length > 0 && !selectedContainsLockedRow.value);
const canBatchReverse = computed(() => isReverseableDocumentList.value && hasListDocumentAction("reverse") && selectedBillRows.value.length > 0 && !selectedContainsLockedRow.value && selectedBillRows.value.every(isAuditedRow));
const canBatchVoid = computed(() => Boolean(currentLifecyclePolicy.value?.voidAllowed) && canOperateDeletion.value && selectedBillRows.value.every(isDraftBillStatus));
const canBatchDelete = computed(() => supportsBatchDelete.value
  && canOperateDeletion.value
  && selectedBillRows.value.every(isDraftBillStatus)
  && selectedBillRows.value.every((row) => row.legacy !== true && String(row.legacy ?? "").toLowerCase() !== "true"));
const selectedBomRows = computed(() => selectedRows.value.filter((row) => String(row.code ?? "").trim()));
const canOperateBomStatus = computed(() => isBomList.value && canMaintainCurrentList.value && selectedBomRows.value.length === 1 && !selectedContainsLockedRow.value);
const canEnableSelectedBom = computed(() => canOperateBomStatus.value && selectedBomRows.value[0]?.auditStatus === "已审核" && !isBomRowEnabled(selectedBomRows.value[0]));
const canDisableSelectedBom = computed(() => canOperateBomStatus.value && selectedBomRows.value[0]?.auditStatus === "已审核" && isBomRowEnabled(selectedBomRows.value[0]));
const purchaseBatchActions: Record<string, string> = {
  "审核": "audit", "反审核": "reverse", "删除": "delete", "作废": "void",
  "关闭": "close", "反关闭": "unclose", "冻结": "freeze", "解冻": "unfreeze"
};
const purchaseBatchType = computed(() => {
  const type = documentActionTypeByListKey[props.listKey];
  return type && ["purchaseOrder", "purchaseIn", "purchaseReturn", "productionTask", "productionPlan", "materialIssue", "materialReturn", "materialScrap", "productIn"].includes(type) ? type : null;
});
const pendingActionRequiresReason = computed(() => ["关闭", "冻结", "作废"].includes(pendingAction.value)
  || Boolean(purchaseBatchType.value && (["反审核", "删除"].includes(pendingAction.value)
    || (!purchaseBatchType.value.startsWith("purchase") && ["反关闭","解冻"].includes(pendingAction.value)))));
const pendingActionTargetCount = computed(() => {
  if (isOpenableDocumentList.value && !isMasterList.value) {
    return selectedUniqueBillRows.value.length;
  }
  return selectedRows.value.length;
});
const canPushDownSalesOut = computed(() => {
  const row = selectedRows.value[0];
  return Boolean(
    isSalesOrderList.value &&
    canReadCurrentList.value && hasDocumentPermission(session.hasPermission, "deliveryNotice", "create") &&
    selectedRows.value.length === 1 &&
    row &&
    isAuditedBillStatus(row) &&
    row?.closeStatus !== "CLOSED" &&
    row?.frozenStatus !== "FROZEN" &&
    hasPositiveQuantity(row?.remainingQty)
  );
});
import { hasReceivableQuantity } from "../shared/ui-constitution/numberFormat";
const canPushDownPurchaseIn = computed(() => {
  const row = selectedRows.value[0];
  return Boolean(
    isPurchaseOrderList.value &&
    canReadCurrentList.value && hasDocumentPermission(session.hasPermission, "purchaseIn", "create") &&
    selectedRows.value.length === 1 &&
    row &&
    isAuditedBillStatus(row) &&
    row?.closeStatus !== "CLOSED" &&
    row?.frozenStatus !== "FROZEN" &&
    hasReceivableQuantity(row)
  );
});
import {useProjection,useCost} from "../modules/master-data/costing/costApi"
import {kg,type Card} from "../modules/master-data/costing/model"
const {rights:weightRights}=useCost()
const weightCards=useProjection<Card>("lookup",()=>isProductMasterList.value && columns.value.some(c=>c.field==="costWeight" && c.visible)?rows.value.map(r=>String(r.code)):[])
const visibleColumns = computed(() => columns.value.filter((column) => column.visible));
const {
  hasListSummary,
  listSummaryTotals,
  listSummaryRowTestId,
  listSummaryFooterValue,
  listSummaryCellTestId
} = useDataListSummary(visibleColumns, displayedRows, isSalesOrderList);
const selectedPreset = computed(() => operationLogPresets.value.find((preset) => preset.id === selectedPresetId.value));
const selectedContainsLockedRow = computed(() => false);
const listToolbarActions = computed<ActionBarItem[]>(() => [
  defineAction("create", {
    visible: canReadCurrentList.value && supportsCreateCurrentList.value && documentPermissionTypeByListKey[props.listKey] !== "stockTransfer",
    title: canMaintainCurrentList.value ? undefined : permissionReason(documentRights(documentPermissionTypeByListKey[props.listKey])?.create ?? maintainPermissionByListKey[props.listKey] ?? ""),
    enabled: canReadCurrentList.value && canMaintainCurrentList.value,
    testId: "list-create"
  }),
  defineAction("batchAttributes", {
    label: "批量修改属性", order: 16,
    visible: props.listKey==="product-master-list" && canMaintainCurrentList.value,
    enabled: props.listKey==="product-master-list" && masterMaintenance.canStart.value && selectedRows.value.length>0,
    testId: "master-batch-attributes"
  }),
  defineAction("stockAlertSettings", {
    label: "安全库存设置",
    order: 20,
    visible: isStockAlertList.value,
    title: canReadCurrentList.value ? undefined : permissionReason(PERMISSIONS.INVENTORY_STOCK_VIEW),
    enabled: canReadCurrentList.value && !props.masterContextSwitching,
    testId: "stock-alert-settings"
  }),
  defineAction("edit", {
    label: masterMaintenance.editLabel.value,
    visible: isMasterList.value,
    title: canMaintainCurrentList.value ? undefined : permissionReason(maintainPermissionByListKey[props.listKey] ?? ""),
    enabled: canMaintainCurrentList.value && masterMaintenance.canEditSelected.value,
    testId: "master-edit"
  }),
  defineAction("copy", {
    label: "复制",
    order: 24,
    visible: canCopyCurrentRecord.value && canMaintainCurrentList.value,
    title: canMaintainCurrentList.value ? undefined : permissionReason(maintainPermissionByListKey[props.listKey] ?? ""),
    enabled: canMaintainCurrentList.value && selectedRows.value.length === 1,
    testId: isBomList.value ? "bom-copy" : "master-copy"
  }),
  defineAction("audit", {
    visible: isMasterList.value && allowedMasterAction("audit"),
    title: allowedMasterAction("audit") ? undefined : permissionReason(props.listKey === "product-master-list" ? PERMISSIONS.MASTER_PRODUCT_AUDIT : PERMISSIONS.MASTER_DATA_MANAGE),
    enabled: allowedMasterAction("audit")
      && selectedRows.value.length > 0
      && isMasterList.value && selectedRows.value.every(isSavedMasterDraft),
    testId: "master-audit"
  }),
  defineAction("reverse", {
    visible: isMasterList.value && allowedMasterAction("audit"),
    title: allowedMasterAction("audit") ? undefined : permissionReason(props.listKey === "product-master-list" ? PERMISSIONS.MASTER_PRODUCT_AUDIT : PERMISSIONS.MASTER_DATA_MANAGE),
    enabled: allowedMasterAction("audit")
      && selectedRows.value.length > 0
      && (!usesSparseMasterPatch.value || selectedRows.value.every(isAuditedMasterRow)),
    testId: "master-reverse-audit"
  }),
  defineAction("enable", {
    visible: (isMasterList.value || isBomList.value) && canMaintainCurrentList.value,
    title: canMaintainCurrentList.value ? undefined : permissionReason(maintainPermissionByListKey[props.listKey] ?? ""),
    enabled: isBomList.value ? canEnableSelectedBom.value : masterMaintenance.canToggleSelectedStatus.value,
    testId: isBomList.value ? "bom-enable" : "master-enable"
  }),
  defineAction("disable", {
    visible: (isMasterList.value || isBomList.value) && canMaintainCurrentList.value,
    title: canMaintainCurrentList.value ? undefined : permissionReason(maintainPermissionByListKey[props.listKey] ?? ""),
    enabled: isBomList.value ? canDisableSelectedBom.value : masterMaintenance.canToggleSelectedStatus.value,
    testId: isBomList.value ? "bom-disable" : "master-disable"
  }),
  defineAction("bomStatusFilter", {
    label: query.status === "禁用" ? "只看启用" : "只看停用",
    order: 172,
    visible: isBomList.value,
    enabled: true,
    testId: "bom-status-filter-toggle"
  }),
  defineAction("batchAudit", {
    label: ["production-plan-list", "production-task-form-list"].includes(props.listKey) ? "批量审核" : "审核",
    visible: supportsBatchAudit.value,
    enabled: hasListDocumentAction("audit") && canBatchAudit.value,
    title: hasListDocumentAction("audit") ? undefined : permissionReason(documentRights(documentPermissionTypeByListKey[props.listKey])?.audit ?? ""),
    testId: "batch-audit"
  }),
  defineAction("batchReverse", {
    title: !documentPermissionTypeByListKey[props.listKey] || hasListDocumentAction("reverse") ? undefined : permissionReason(documentRights(documentPermissionTypeByListKey[props.listKey])?.reverse ?? ""),
    label: ["production-plan-list", "production-task-form-list"].includes(props.listKey) ? "批量反审核" : "反审核",
    visible: isReverseableDocumentList.value && hasListDocumentAction("reverse"),
    enabled: canBatchReverse.value,
    testId: "batch-reverse"
  }),
  defineAction("pushSalesOut", {
    label: "发货通知",
    visible: isSalesOrderList.value && hasDocumentPermission(session.hasPermission, "deliveryNotice", "create"),
    enabled: canPushDownSalesOut.value,
    testId: "push-sales-out"
  }),
  defineAction("pushPurchaseIn", {
    label: "采购入库",
    visible: isPurchaseOrderList.value && hasDocumentPermission(session.hasPermission, "purchaseIn", "create"),
    enabled: canPushDownPurchaseIn.value,
    testId: "push-purchase-in"
  }),
  defineAction("batchClose", {
    title: !documentPermissionTypeByListKey[props.listKey] || hasListDocumentAction("audit") ? undefined : permissionReason(documentRights(documentPermissionTypeByListKey[props.listKey])?.audit ?? ""),
    visible: supportsBatchCloseFreeze.value && hasListDocumentAction("audit"),
    enabled: canBatchClose.value,
    testId: "batch-close"
  }),
  defineAction("batchUnclose", {
    title: !documentPermissionTypeByListKey[props.listKey] || hasListDocumentAction("audit") ? undefined : permissionReason(documentRights(documentPermissionTypeByListKey[props.listKey])?.audit ?? ""),
    visible: supportsBatchCloseFreeze.value && hasListDocumentAction("audit"),
    enabled: canBatchUnclose.value,
    testId: "batch-unclose"
  }),
  defineAction("batchFreeze", {
    title: !documentPermissionTypeByListKey[props.listKey] || hasListDocumentAction("audit") ? undefined : permissionReason(documentRights(documentPermissionTypeByListKey[props.listKey])?.audit ?? ""),
    visible: supportsBatchCloseFreeze.value && hasListDocumentAction("audit"),
    enabled: canBatchFreeze.value,
    testId: "batch-freeze"
  }),
  defineAction("batchUnfreeze", {
    title: !documentPermissionTypeByListKey[props.listKey] || hasListDocumentAction("audit") ? undefined : permissionReason(documentRights(documentPermissionTypeByListKey[props.listKey])?.audit ?? ""),
    visible: supportsBatchCloseFreeze.value && hasListDocumentAction("audit"),
    enabled: canBatchUnfreeze.value,
    testId: "batch-unfreeze"
  }),
  defineAction("batchVoid", {
    title: !documentPermissionTypeByListKey[props.listKey] || hasListDocumentAction("delete") ? undefined : permissionReason(documentRights(documentPermissionTypeByListKey[props.listKey])?.delete ?? ""),
    visible: Boolean(currentLifecyclePolicy.value?.voidAllowed) && hasListDocumentAction("delete"),
    enabled: canBatchVoid.value,
    testId: "batch-void"
  }),
  defineAction("refresh", {
    enabled: !refreshingEmpty.value,
    label: refreshingEmpty.value ? "刷新中…" : undefined,
    testId: "list-refresh"
  })
].map((action) => ({
  ...action,
  enabled: action.enabled !== false && !(isMasterList.value && (masterMaintenance.busy.value || props.masterContextSwitching))
    && !(isMasterList.value && ["audit", "reverse", "enable", "disable", "batchDelete"].includes(action.key) && !masterMaintenance.canStart.value)
})));
const listMoreActions = computed<ActionBarItem[]>(() => [
  defineAction("importData", {
    visible: supportsMasterDataImport.value && canMaintainCurrentList.value,
    title: canMaintainCurrentList.value ? undefined : permissionReason(maintainPermissionByListKey[props.listKey] ?? ""),
    enabled: canMaintainCurrentList.value && !masterMaintenance.busy.value,
    testId: "list-import"
  }),
  defineAction("export", {
    title: canReadCurrentList.value ? undefined : "需要当前列表的读取权限，请联系管理员",
    enabled: !exporting.value && canReadCurrentList.value && !props.masterContextSwitching && !listFilters.value.conflict && (!isStockReport.value || Boolean(appliedReport.value)),
    testId: "list-export"
  }),
  defineAction("batchDelete", {
    title: !documentPermissionTypeByListKey[props.listKey] || hasListDocumentAction("delete") ? undefined : permissionReason(documentRights(documentPermissionTypeByListKey[props.listKey])?.delete ?? ""),
    visible: documentPermissionTypeByListKey[props.listKey]
      ? supportsBatchDelete.value && hasListDocumentAction("delete")
      : isMasterList.value && allowedMasterAction("delete") && canDeleteMaster.value,
    enabled: isMasterList.value
      ? masterMaintenance.canStart.value && selectedRows.value.length > 0 && !selectedContainsLockedRow.value && selectedRows.value.every(isSavedMasterDraft)
      : canBatchDelete.value,
    testId: "batch-delete"
  })
]);
const createAction = computed(() => listToolbarActions.value.find(a => a.key === "create"));
const lifecycleKeys = ["batchReverse", "batchVoid", "batchFreeze", "batchUnfreeze", "batchClose", "batchUnclose"];
const listOverflowKeys = computed(() => [
  ...lifecycleKeys, "disable", "importData",
  ...(documentPermissionTypeByListKey[props.listKey] ? [] : ["batchDelete"])
]);
const displayedActions = computed(() => {
  const empty = !selectedRows.value.length;
  const alwaysVisible = ["refresh", "export", "importData", "stockAlertSettings", "bomStatusFilter"];
  const documentActions = ["batchAudit", "batchDelete", ...lifecycleKeys];
  return [...listToolbarActions.value, ...listMoreActions.value].flatMap(action => {
    if (action.key === "create") return [];
    if (!empty || action.title || alwaysVisible.includes(action.key)) return [action];
    if (isMasterList.value && action.key === "audit") {
      return [{ ...action, enabled: false, title: "请先勾选未审核记录" }];
    }
    if (documentPermissionTypeByListKey[props.listKey] && documentActions.includes(action.key)) {
      return [{ ...action, enabled: false, title: "请先勾选至少一条单据" }];
    }
    return [];
  });
});
const {
  categories: productCategories,
  loadingCategories: loadingProductCategories,
  categoryMessage: productCategoryMessage,
  pinnedCategory,
  resetCategories,
  loadCategories: loadProductCategories
} = useProductCategoryFacet();
const { names, loadingNames, nameMessage, pinnedName, loadNames, resetNames } = useProductNameFacet();
const presetCreate = ref<"category" | "name">();
watch(() => categoryUI.value.manage, allowed => { if (!allowed) presetCreate.value = undefined; }, { flush:"sync" });
const selectedBranch = computed(() => productCategories.value.find(item=>item.name===selectedProductCategory.value));
function openPresetCreate(facet: "category" | "name") {
  if (categoryUI.value.manage && session.accountSetId.value && (!selectedProductCategory.value || selectedBranch.value))
    presetCreate.value = facet;
}
async function refreshPreset() {
  const context = listContext.value;
  const category = selectedProductCategory.value;
  const created = presetCreate.value;
  presetCreate.value = undefined;
  if (created === "category") await loadProductCategories(category);
  if (context === listContext.value && !listUnmounted) await refreshNames();
}
function refreshNames() {
  const name = selectedProductName.value;
  const category = selectedProductCategory.value;
  if (category && !selectedBranch.value) { resetNames(); return; }
  return loadNames(name, () => {
    if (selectedProductName.value === name && selectedProductCategory.value === category) {
      selectedProductName.value = "";
      if (!pendingProductRestore) void reload();
    }
  },selectedBranch.value?.id);
}
const columnReorder = useColumnReorder<ListColumn>({
  getColumns: () => columns.value,
  setColumns: (nextColumns) => {
    columns.value = nextColumns;
  },
  getKey: (column) => column.field,
  getTitle: (column) => column.title,
  normalize: normalizeListColumns,
  onReorder: () => {
    saveColumnPreferences();
  }
});
const draggingColumnTitle = columnReorder.draggingTitle;
const listFillColumn = computed(() => {
  if (props.listKey === "unit-master-list") return "code";
  if (props.listKey === "kit-analysis-list") return "materialName";
  if (["product-name-list", "product-category-list", "supplier-master-list",
    "warehouse-master-list", "production-department-list", "inventory-query-list"].includes(props.listKey)) return "name";
  if (["stock-alert-list", "material-scrap-form-list"].includes(props.listKey)) return "productName";
});
const listTableMinWidth = computed(() => {
  const utilityColumnsWidth = 42;
  const contentWidth = visibleColumns.value.reduce((sum, column) => sum + (column.width ?? column.minWidth ?? 120), utilityColumnsWidth);
  return contentWidth;
});
const listCoreColumns = computed<TableCoreColumn[]>(() => [
  {
    key: "__selection",
    title: "",
    width: 42,
    minWidth: 42,
    fixed: "left",
    filterable: false,
    resizable: false,
    headerClass: "vxe-header--column list-checkbox-column col--fixed col--checkbox",
    cellClass: "vxe-body--column list-checkbox-column col--fixed col--checkbox"
  },
  ...visibleColumns.value.map((column) => ({
    key: column.field,
    title: column.title,
    width: column.width ?? column.minWidth ?? 120,
    defaultWidth: column.defaultWidth,
    manualWidth: column.manualWidth,
    minWidth: Math.max(column.minWidth ?? 70, sortableColumn(column.field) ? column.title.length * 12 + 54 : 0),
    align: column.align,
    filterable: true,
    resizable: true,
    filterActive: isFilterActive(column.field),
    dragging: columnReorder.draggingKey.value === column.field,
    dragOver: columnReorder.dragOverKey.value === column.field,
    dragTestId: `column-drag-${column.field}`,
    filterTestId: `column-filter-${column.field}`,
    resizeTestId: `column-resize-${column.field}`,
    headerClass: "vxe-header--column",
    cellClass: "vxe-body--column"
  }))
]);

const documentActionTypeByListKey: Partial<Record<string, DocumentType | "productionPlan">> = {
  "production-plan-list": "productionPlan",
  "sales-quote-form-list": "salesQuote",
  "sales-order-form-list": "salesOrder",
  "delivery-notice-form-list": "deliveryNotice",
  "sales-out-list": "salesOut",
  "sales-out-form-list": "salesOut",
  "sales-return-form-list": "salesReturn",
  "purchase-order-form-list": "purchaseOrder",
  "purchase-in-list": "purchaseIn",
  "purchase-in-form-list": "purchaseIn",
  "purchase-return-form-list": "purchaseReturn",
  "production-task-form-list": "productionTask",
  "material-issue-form-list": "materialIssue",
  "material-return-form-list": "materialReturn",
  "material-scrap-form-list": "materialScrap",
  "product-in-form-list": "productIn",
  "other-in-form-list": "otherStockIn",
  "other-out-form-list": "otherStockOut",
  "stock-transfer-form-list": "stockTransfer",
  "stock-count-form-list": "stockCount",
  "stock-count-gain-form-list": "stockCountGain",
  "stock-count-loss-form-list": "stockCountLoss",
};
const deleteSupportedDocumentTypes = new Set<DocumentType>([
  "salesQuote",
  "salesOrder",
  "deliveryNotice",
  "salesOut",
  "salesReturn",
  "purchaseOrder",
  "purchaseIn",
  "purchaseReturn",
  "materialScrap",
]);

function closeColumnControls() {
  columnReorder.reset();
  columnDraft.value = [];
  columnDialogOpen.value = false;
  filterDialogOpen.value = false;
  activeFilterColumn.value = null;
  activeFilterValue.value = "";
}

let dismissReadError: (() => void) | undefined;
function setReadError(message?: string) {
  dismissReadError?.();
  dismissReadError = message ? appFeedback.error(message) : undefined;
}
onBeforeUnmount(() => setReadError());

function invalidateListState() {
  invalidateBatch();
  appliedReport.value = null;
  reportTotals.value = [];
  documentContextRevision += 1;
  reloadSerial += 1;
  cancelExport();
  closeColumnControls();
  closePendingAction();
  closeKitDemandSources();
  closeOperationLogDetail();
  batchMessage.value = "";
  exportMessage.value = "";
  stockAlertRead.cancel();
  stockAlertSettingsOpen.value = false;
  stockAlertSettingsBusy.value = false;
  stockAlertSettingsMessage.value = "";
  stockAlertSettings.value = [];
  Object.assign(stockAlertSettingForm, { productCode: "", warehouseCode: "", safetyQty: "", maxQty: "" });
  selectedRows.value = [];
  rows.value = [];
  total.value = 0;
  loading.value = true;
  stateMessage.value = "";
}

const listContext = computed(() => JSON.stringify([
  session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value,
  props.listKey, activeStockAlertProduct.value?.productCode, activeStockAlertProduct.value?.productName, activePendingTodo.value?.revision
]));
watch([listContext, () => query.page, () => query.scope, isDetailView, canReadCurrentList, () => props.masterContextSwitching],
  () => setReadError(), { flush: "sync" });
// Both watchers read displayedRows during registration, including the initial list filters.
watch([kitAnalysisMode,()=>props.listKey,displayedRows],cancelGroup,{flush:"sync"});
onBeforeUnmount(cancelGroup);
if(co)watch([displayedRows,()=>props.listKey,co.revision,co.scope],async([page,list],_,cleanup)=>{
  priorities.value={};
  const type=priorityLists[list];
  if(!type)return;
  const ids=[...new Set(page.map(priorityId).filter(id=>/^[0-9a-f-]{36}$/i.test(id)))];
  let stale=false;
  cleanup(()=>{stale=true;});
  for(let i=0;!stale && i<ids.length;i+=100){
    const results=await co.request<Priority[]>("collaboration/priority",{type,ids:ids.slice(i,i+100)}).catch(()=>[]);
    if(!stale)for(const p of results)priorities.value[p.id]=p;
  }
},{immediate:true});

let productContext = "";
let pendingProductRestore: symbol | undefined;
watch(() => isProductMasterList.value ? [query.terms, query.keyword, query.status, selectedProductCategory.value, selectedProductName.value, activeFacet.value, snapshotColumnFilters()] : null, () => {
  if (productContext && productContext === listContext.value) {
    emit("productFilters", {
      context: productContext, category: selectedProductCategory.value, name: selectedProductName.value, activeFacet: activeFacet.value,
      keyword: query.keyword, terms: query.terms, status: query.status, columns: snapshotColumnFilters()
    });
  }
}, { flush: "sync" });

// Invalidate synchronously, then read the final user, account and page together after a context change.
watch(listContext, () => {
  kitTask.value=kitInput.value="";
  trackingMode.value="all";
  productContext = "";
  pendingProductRestore = undefined;
  invalidateListState();
  for (const key of Object.keys(columnFilterSnapshots)) delete columnFilterSnapshots[key];
  operationLogPresets.value = [];
  selectedPresetId.value = "";
  presetName.value = "";
  presetCreate.value = undefined;
  resetNames();
  activeFacet.value = "category";
  resetCategories();
  categoryCollapsed.value = false;
  selectedProductCategory.value = "";
  selectedProductName.value = "";
}, { flush: "sync" });

const listOwner = useTabStore().activeTab.value;
const listSlot = tabSessions.slot(listOwner.id);
const documentListType = documentPermissionTypeByListKey[props.listKey] || readOnlyDocumentListTypes[props.listKey]
  || (isBomList.value ? "bom" : isInventoryList.value ? "inventory" : "");
const reviewNo=ref("");
const canPreview=computed(()=>!!documentPermissionTypeByListKey[props.listKey] && canReadCurrentList.value
  && !props.masterContextSwitching && !!session.accountSetId.value && isOpenableListRecord.value);
function reviewNumber(row:Record<string,unknown>){return String(row.billNo ?? row.bill_no ?? "");}
const reviewNumbers=computed(()=>[...new Set(displayedRows.value.map(reviewNumber).filter(Boolean))]);
const draftNumbers=computed(()=>displayedRows.value.filter(isDraftBillStatus).map(reviewNumber));
function selectReview(row:Record<string,unknown>){
  if (!documentBatchBusy.value && reviewNo.value && reviewNumber(row)) reviewNo.value=reviewNumber(row);
}
function reviewAttrs(row:Record<string,unknown>){
  return reviewNo.value ? {onClick:(event:MouseEvent)=>{
    if (!(event.target as Element).closest("input,button,a,[role=checkbox]")) selectReview(row);
  },"aria-current":reviewNumber(row)===reviewNo.value} : {};
}
watch([listContext,()=>props.masterContextSwitching,()=>session.permissionCodes.value.slice().sort().join(",")],
  ()=>{reviewNo.value="";},{flush:"sync"});
const showAuditSwitch = computed(() => !activePendingTodo.value
  && Boolean(documentPermissionTypeByListKey[props.listKey] || isBomList.value));
const cache = listSlot.get("list") as string | undefined;
let restoredList = false;
let quietRefresh = false;
if (cache && canReadCurrentList.value && documentListType) {
  const saved = JSON.parse(cache);
  if (saved.context === listContext.value) {
    isDetailView.value = saved.detail;
    committedKeyword = saved.committedKeyword;
    kitAnalysisMode.value = saved.analysis;
    kitInput.value = saved.kitInput;
    kitTask.value = saved.task;
    trackingMode.value = saved.tracking;
    reportTotals.value = saved.reportTotals;
    resetColumns();
    Object.assign(query,saved.query);
    reportSort.value = saved.sort;
    replaceColumnFilters(saved.columns);
    if (!saved.pending) {
      rows.value = saved.rows;
      selectedRows.value = rows.value.filter(row => saved.keys.includes(rowKey(row)));
      total.value = saved.total;
      listState.value = rows.value.length ? "ready" : "empty";
    }
    loading.value = Boolean(saved.pending);
    restoredList = true;
  }
}
function signature() {
  return JSON.stringify([masterListContext(), isDetailView.value, query, listFilters.value, reportSort.value,
    productionFilters(), kitAnalysisMode.value, committedKeyword]);
}

async function refreshFromToolbar() {
  if (refreshingEmpty.value) return;
  if (loading.value || rows.value.length || listState.value !== "empty" || lastEmptyQuery !== signature()) {
    return reload();
  }
  refreshingEmpty.value = true;
  try {
    await refreshInPlace();
  } finally {
    refreshingEmpty.value = false;
  }
}

function refreshInPlace() {
  quietRefresh = true;
  return reload();
}
const mutationActions:Record<string, DocumentMutation["action"]> = {
  delete:"deleted", validity:"validity-changed", audit:"approved", reverse:"unapproved", void:"voided", close:"closed", unclose:"reopened", freeze:"frozen", unfreeze:"unfrozen"
};
let publishingBatch = false;
function publishBatch(type:string, verb:string, numbers:string[]) {
  const action = mutationActions[verb];
  if (!action) return;
  publishingBatch = true;
  try {
    for (const billNo of numbers) emitDocumentMutated({accountSetId:session.accountSetId.value,documentType:type,billNo,action});
  } finally {
    publishingBatch = false;
  }
}
const unsubscribeMutation = onDocumentMutated(event => {
  if (publishingBatch) return;
  if (event.accountSetId === session.accountSetId.value && event.documentType === documentListType) refreshInPlace();
});
onBeforeUnmount(() => {
  rowsQuery?.abort();
  stockAlertRead.cancel();
  closeOperationLogDetail();
  unsubscribeMutation();
  invalidateBatch();
  // A tab switch can interrupt a quick filter. Restore only the query and refetch before showing rows.
  const pending = loading.value && showAuditSwitch.value && Boolean(rowsQuery) && !props.masterContextSwitching;
  if (documentListType && canReadCurrentList.value && (pending || (!loading.value && ["ready","empty"].includes(listState.value)))) {
    listSlot.set("list",JSON.stringify({
      committedKeyword, analysis:kitAnalysisMode.value, kitInput:kitInput.value, task:kitTask.value,
      tracking:trackingMode.value, reportTotals:reportTotals.value,
      context:listContext.value, detail:isDetailView.value, query, columns:snapshotColumnFilters(), sort:reportSort.value,
      ...(pending ? { pending: true } : { rows:rows.value, total:total.value, keys:selectedRows.value.map(row=>rowKey(row)) })
    }));
  } else listSlot.delete("list");
});
function preserveListAnchor() {
  const viewport = document.querySelector<HTMLElement>('[data-testid="list-page-'+CSS.escape(props.listKey)+'"] .table-core-inner');
  if (!viewport) return;
  const top = viewport.getBoundingClientRect().top;
  const anchor = Array.from(viewport.querySelectorAll<HTMLElement>('[data-testid^="list-select-toggle-"]'))
    .find(el=>el.getBoundingClientRect().bottom > top);
  const key = anchor?.dataset.testid;
  const offset = anchor?.getBoundingClientRect().top ?? 0;
  const {scrollTop,scrollLeft} = viewport;
  return () => {
    if (!viewport.isConnected) return;
    const target = key && viewport.querySelector<HTMLElement>('[data-testid="'+CSS.escape(key)+'"]');
    viewport.scrollTo(scrollLeft, target ? viewport.scrollTop + target.getBoundingClientRect().top - offset : scrollTop);
  };
}
async function loadCurrentList() {
  filtersExpanded.value = false;
  if (!isProductMasterList.value && restoredList) {
    restoredList = false;
    if (loading.value) void reload();
    else refreshInPlace();
    return;
  }
  if (props.listKey === "purchase-order-tracking") return;
  if (isKitAnalysisList.value) kitAnalysisMode.value = "TASK";
  loadDetailViewPreference();
  resetColumns();
  resetQuery(false);
  void loadOperationLogPresets(true);
  if (isProductMasterList.value) {
    const saved = props.savedProductFilters;
    if (saved?.context === listContext.value) {
      query.keyword = saved.keyword;
      query.terms = saved.terms ?? [];
      query.status = saved.status;
      replaceColumnFilters(saved.columns);
      selectedProductCategory.value = saved.category;
      selectedProductName.value = saved.name;
      activeFacet.value = saved.activeFacet;
    }
    productContext = listContext.value;
    const category = selectedProductCategory.value;
    const token = pendingProductRestore = Symbol();
    await loadProductCategories(category, () => {
      if (pendingProductRestore === token && selectedProductCategory.value === category) selectedProductCategory.value = "";
    });
    if (pendingProductRestore !== token || listUnmounted) return;
    await refreshNames();
    if (pendingProductRestore !== token || listUnmounted) return;
    pendingProductRestore = undefined;
  }
  void reload();
}
watch(listContext, loadCurrentList);
watch([() => props.listKey, () => props.refreshRevision], ([key], [previous]) => {
  if (key === previous) void reload();
});
onMounted(loadCurrentList);

watch(canViewOperationLogPlatformScopes, (allowed) => {
  if (!allowed && query.scope !== "current") {
    query.scope = "current";
  }
});

watch(() => query.scope, (scope, previousScope) => {
  if (!isOperationLogList.value || scope === previousScope) {
    return;
  }
  reloadSerial += 1;
  cancelExport();
  query.page = 1;
  loading.value = true;
  exportMessage.value = "";
  selectedRows.value = [];
  rows.value = [];
  total.value = 0;
  listState.value = "ready";
  stateMessage.value = "";
  closeOperationLogDetail();
  void nextTick(() => {
    if (isOperationLogList.value && query.scope === scope) {
      void reload();
    }
  });
}, { flush: "sync" });

// Default presets are suggestions for an untouched query, never a late form reset.
watch(() => [snapshotOperationLogQuery(), snapshotColumnFilters()], () => {
  if (isOperationLogList.value) operationLogQueryRevision += 1;
}, { deep: true, flush: "sync" });

watch(masterListContext, () => {
  operationLogPresetLoadSerial += 1;
}, { flush: "sync" });

onUnmounted(() => {
  // Let dispatched writes settle even when the list is unmounted.
  listUnmounted = true;
  documentContextRevision += 1;
  reloadSerial += 1;
  cancelExport();
  operationLogPresetLoadSerial += 1;
});

function resetColumns() {
  const defaults = defaultColumnsForCurrentView();
  const saved = loadColumnPreferences();
  if (!saved.length || !isValidStoredColumnPreference(saved, defaults)) {
    columns.value = normalizeListColumns(defaults);
    return;
  }
  const defaultByField = new Map(defaults.map((column) => [column.field, column]));
  const restored: ListColumn[] = [];
  saved.forEach((savedColumn) => {
    const current = defaultByField.get(savedColumn.field);
    if (!current) {
      return;
    }
    defaultByField.delete(current.field);
    restored.push({
      ...current,
      manualWidth: Number.isFinite(savedColumn.width) && (savedColumn.manualWidth ?? savedColumn.width !== current.width),
      width: Number.isFinite(savedColumn.width) ? Math.min(9999, Math.max(current.minWidth ?? 70, savedColumn.width!)) : current.width,
      visible: savedColumn.visible !== false
    });
  });
  const merged = mergeSavedColumnsWithDefaults(restored, defaults);
  if (props.listKey === "purchase-summary-report") {
    const codes = merged.filter(c => ["productCode","partnerMaterialCode"].includes(c.field));
    if (codes.length && !codes.some(c => c.visible)) codes[0].visible = true;
  }
  columns.value = normalizeListColumns(merged);
}

function defaultColumnsForCurrentView() {
  const defaults = (isDetailView.value ? detailColumnsForList() : definition.value.columns).slice();
  if(isProductMasterList.value && weightRights.value.read) defaults.splice(3,0,{field:"costWeight",title:"下料毛重(kg)",width:135,visible:false})
  return defaults.map(c => listColumnDefaults(props.listKey,c));
}

function openColumnSettings() {
  columnDraft.value = columns.value.map(c => ({ ...c }));
  columnDialogOpen.value = true;
}

async function reload() {
  // Coalesce filter changes during preset verification into the final live query.
  if (pendingProductRestore) return;
  const silent = quietRefresh;
  quietRefresh = false;
  if (documentBatchBusy.value && !silent) return;
  if (!silent) appliedReport.value = null;
  if (!silent) reviewNo.value = "";
  if (!silent) reportTotals.value = [];
  if (listUnmounted) return;
  cancelExport();
  if (!canReadCurrentList.value) {
    rows.value = [];
    selectedRows.value = [];
    total.value = 0;
    loading.value = false;
    listState.value = "forbidden";
    stateMessage.value = "当前账号没有此列表的读取权限。";
    return;
  }
  const context = masterListContext();
  const serial = ++reloadSerial;
  rowsQuery?.abort();
  rowsQuery=undefined;
  projectionRequest?.abort();
  projectedBills.value = undefined;
  const listKey = props.listKey;
  const view = isDetailView.value ? "detail" : "header";
  const analysisMode = isKitAnalysisList.value ? kitAnalysisMode.value : undefined;
  if (isKitAnalysisList.value) closeKitDemandSources();
  const filters = listFilters.value;
  exportMessage.value = "";
  loading.value = !silent;
  if (!silent) {
    listState.value = "ready";
    stateMessage.value = "";
  }
  if (!silent || filters.conflict) {
    if (!isMasterList.value) selectedRows.value = [];
    rows.value = [];
    total.value = 0;
  }
  if ((analysisMode !== undefined || isInventoryList.value) && props.masterContextSwitching) { loading.value=false; return; }
  if (filters.conflict) {
    selectedRows.value = [];
    listState.value = "empty";
    loading.value = false;
    return;
  }
  const request: import("../services/listApi").ListQuery = {
    ...query, view, ...listSortParams(listKey, analysisMode), columnFilters: { ...filters.request, ...productionFilters() },
    ...(isStockReport.value ? { keyword: committedKeyword, ...reportSort.value } : {})
  };
  const initial = signature();
  const read = rowsQuery = new AbortController();
  try {
    const response = await readWithin(signal => fetchListRows(listKey, request, {
      signal, parseResponse: /^(sales-|purchase-|delivery-notice-)/.test(listKey) ? parseTradeListJson : undefined
    }),read.signal);
    if ((silent && initial !== signature()) || listUnmounted || !canReadCurrentList.value || context !== masterListContext() || serial !== reloadSerial || listKey !== props.listKey || view !== (isDetailView.value ? "detail" : "header")
      || (analysisMode !== undefined && (analysisMode !== kitAnalysisMode.value || props.masterContextSwitching))) {
      return;
    }
    if (response.ok && response.data) {
      setReadError();
      if (isStockReport.value) {
        appliedReport.value = request;
        reportTotals.value = response.data.totals ?? [];
      }
      const restore = silent && preserveListAnchor();
      const selected = new Map(selectedRows.value.map(row => [rowKey(row), row.version]));
      rows.value = response.data.rows.map(normalizeListRow);
      if (silent) selectedRows.value = rows.value.filter(row => selected.has(rowKey(row))
        && (!isSalesOrderList.value || selected.get(rowKey(row)) === row.version));
      if (restore) void nextTick(restore);
      if (isMasterList.value) masterMaintenance.restoreSelection(rows.value);
      total.value = response.data.total;
      if ((isOpenableListRecord.value || isBomList.value) && !pageFilterLabels.value) {
        const controller = projectionRequest = new AbortController();
        const current = () => !controller.signal.aborted && !listUnmounted && serial === reloadSerial
          && context === masterListContext() && listKey === props.listKey && canReadCurrentList.value;
        void projectBills(response.data, request, next => fetchListRows(listKey, next, {signal:AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])}), current, listKey === "bom-list")
          .then(numbers => { if (current()) projectedBills.value = numbers; });
      }
      lastEmptyQuery = response.data.rows.length ? undefined : initial;
      listState.value = response.data.rows.length ? "ready" : "empty";
    } else if (silent && !response.forbidden) {
      setReadError(response.message || "列表刷新失败，请重试。");
    } else {
      if (response.forbidden) {
        // The previous snapshot can still start an export while a silent read is pending.
        appliedReport.value = null;
        reportTotals.value = [];
        outputTask.cancel();
        cancelExport();
      }
      selectedRows.value = [];
      rows.value = [];
      total.value = 0;
      listState.value = response.forbidden ? "forbidden" : "error";
      stateMessage.value = response.message;
      setReadError(response.forbidden ? undefined : response.message || "列表读取失败，请重试。");
    }
  } catch {
    if (read !== rowsQuery || listUnmounted || !canReadCurrentList.value || context !== masterListContext() ||
        serial !== reloadSerial || initial !== signature()) return;
    setReadError("列表读取失败或超时，请刷新重试。");
    if (!silent) {
      listState.value = "error";
      stateMessage.value = "列表读取失败或超时，请刷新重试。";
    }
  } finally {
    if (read === rowsQuery) {
      rowsQuery = undefined;
      if (serial === reloadSerial) loading.value = false;
    }
  }
}

function masterListContext() {
  return JSON.stringify([listContext.value, documentContextRevision]);
}

function resetProductionColumns() {
  resetColumns();
  const allowed = new Set(definition.value.columns.map(column => column.field));
  for (const key of Object.keys(columnFilters)) {
    if (!allowed.has(key)) delete columnFilters[key];
  }
  if (reportSort.value.sortField && !allowed.has(reportSort.value.sortField)) reportSort.value = {};
  persistCurrentColumnFilters();
}

watch(() => JSON.stringify([
  canReadCurrentList.value, hasListDocumentAction("create"), hasListDocumentAction("audit"),
  hasListDocumentAction("reverse"), hasListDocumentAction("delete"),
  (props.listKey==="task-track-report" || isKitAnalysisList.value) && session.hasPermission(PERMISSIONS.PRODUCTION_DOCUMENT_READ),
  isInventoryList.value && session.hasPermission(PERMISSIONS.INVENTORY_STOCK_ALERT_MANAGE)
]), () => {
  if (props.listKey === "task-track-report" || isKitAnalysisList.value) resetProductionColumns();
  invalidateListState();
  void reload();
}, { flush: "sync" });

watch(() => props.masterContextSwitching, () => {
  if (!isKitAnalysisList.value && !isInventoryList.value) return;
  invalidateListState();
  void reload();
}, { flush: "sync" });

function toggleRowSelection(row: Record<string, unknown>, checked: boolean) {
  if (documentBatchBusy.value) return;
  if (isMasterList.value && (masterMaintenance.busy.value || props.masterContextSwitching)) return;
  updateRowSelection(row, checked);
  if (isMasterList.value) masterMaintenance.rememberSelection(row, checked);
}

function toggleAllDisplayedRows(checked: boolean) {
  if (documentBatchBusy.value) return;
  if (isMasterList.value && (masterMaintenance.busy.value || props.masterContextSwitching)) return;
  updateAllDisplayedRows(checked);
  if (isMasterList.value) for (const row of displayedRows.value) masterMaintenance.rememberSelection(row, checked);
}

watch([canReadCurrentList, listContext, () => query.page, () => query.scope, () => props.masterContextSwitching,
  isDetailView, kitAnalysisMode], cancelExport, { flush: "sync" });

async function exportCurrentList() {
  if (exporting.value) return;
  if (isStockReport.value && !appliedReport.value) return;
  if (listUnmounted || !canReadCurrentList.value || props.masterContextSwitching || listFilters.value.conflict) return;
  const beforeConfirm = exportSerial;
  const localFilters = pageFilterLabels.value;
  if (localFilters && !await appFeedback.confirm({ title: "确认操作", message: `“${localFilters}”仅筛选本页。引出文件会包含服务端查询条件下的所有页，包括被这些列筛选隐藏的行。是否继续引出？` })) return;
  if (beforeConfirm !== exportSerial || exporting.value || listUnmounted || !canReadCurrentList.value ||
      props.masterContextSwitching || localFilters !== pageFilterLabels.value) return;
  const context = masterListContext();
  const serial = ++exportSerial;
  const listKey = props.listKey;
  const view = isDetailView.value ? "detail" : "header";
  const scope = isOperationLogList.value ? query.scope : null;
  const analysisMode = isKitAnalysisList.value ? kitAnalysisMode.value : undefined;
  exportMessage.value = "";
  const controller = exportController = new AbortController();
  exporting.value = true;
  const result = await outputTask.run("list", signal => exportListRows(listKey, appliedReport.value ?? { ...query, view, ...listSortParams(listKey, analysisMode), columnFilters: { ...listFilters.value.request, ...productionFilters() } }, signal, definition.value.title), controller.signal)
    .finally(() => {
      if (exportController === controller) {
        exporting.value = false;
        exportController = undefined;
      }
    });
  if (
    listUnmounted || !canReadCurrentList.value || props.masterContextSwitching || context !== masterListContext()
    || controller.signal.aborted || serial !== exportSerial
    || listKey !== props.listKey
    || view !== (isDetailView.value ? "detail" : "header")
    || (scope !== null && scope !== query.scope)
    || (analysisMode !== undefined && analysisMode !== kitAnalysisMode.value)
  ) {
    return;
  }
  if (!result?.ok || !result.blob) return;
  if (downloadBlob(result.blob, result.fileName, {testId:"list-export-download-link"}) && localFilters)
    appFeedback.info("已引出服务端查询结果，未应用本页筛选。");
}

function closeStockAlertSettings() {
  if (stockAlertSettingsBusy.value) return;
  stockAlertRead.cancel();
  stockAlertSettingsOpen.value = false;
}

async function openStockAlertSettings() {
  if (!isStockAlertList.value || !canReadCurrentList.value || props.masterContextSwitching || stockAlertSettingsBusy.value) return;
  stockAlertSettingsOpen.value = true;
  stockAlertSettings.value = [];
  stockAlertSettingsMessage.value = "";
  stockAlertSettingForm.productCode = activeStockAlertProduct.value?.productCode ?? "";
  stockAlertSettingForm.warehouseCode = "";
  editingAlert.value = undefined;
  stockAlertSettingForm.safetyQty = "";
  stockAlertSettingForm.maxQty = "";
  await loadStockAlertSettings();
}

async function loadStockAlertSettings() {
  if (!stockAlertSettingsOpen.value || !isStockAlertList.value || !canReadCurrentList.value || props.masterContextSwitching) return;
  const context = masterListContext();
  const current = () => !listUnmounted && context === masterListContext() && stockAlertSettingsOpen.value
    && canReadCurrentList.value && !props.masterContextSwitching;
  await stockAlertRead.run(signal => fetchStockAlertSettings(signal), result => {
    if (!current()) return;
    stockAlertSettings.value = result.data;
    if (!result.ok) stockAlertSettingsMessage.value = result.message;
  }, () => {
    if (current()) stockAlertSettingsMessage.value = "读取安全库存设置超时，请关闭后重试。";
  });
}

async function submitStockAlertSetting() {
  if (!stockAlertSettingsOpen.value || !canMaintainStockAlert.value || stockAlertSettingsBusy.value) return;
  stockAlertSettingsMessage.value = "";
  stockAlertAttempt.value++;
  const productCode = activeStockAlertProduct.value?.productCode ?? stockAlertSettingForm.productCode.trim();
  const warehouseCode = stockAlertSettingForm.warehouseCode.trim();
  const safetyQty = String(stockAlertSettingForm.safetyQty).trim();
  const maxQty = String(stockAlertSettingForm.maxQty).trim() || null;
  const valid = /^\d{1,14}(?:\.\d{1,4})?$/;
  if (!productCode || !warehouseCode || !valid.test(safetyQty) || (maxQty !== null && !valid.test(maxQty))) {
    stockAlertSettingsMessage.value = "请填写物料和仓库，库存数量须为非负数，整数最多14位，小数最多4位。";
    return;
  }
  const scaled = (value: string) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole + fraction.padEnd(4, "0"));
  };
  if (maxQty !== null && scaled(maxQty) < scaled(safetyQty)) {
    stockAlertSettingsMessage.value = "库存上限不能低于最低安全量。";
    return;
  }
  const before = editingAlert.value;
  if (before && (before.productCode !== productCode || before.warehouseCode !== warehouseCode)) {
    stockAlertSettingsMessage.value = "编辑时不能切换物料或仓库，请重新打开设置。";
    return;
  }
  await changeStockAlertSetting(() => saveStockAlertSetting({ productCode, warehouseCode, safetyQty, maxQty, id: before?.id, expectedVersion: before?.version }), "安全库存设置已保存");
}

async function changeStockAlertSetting(change: () => Promise<{ ok: boolean; message: string }>, successMessage: string) {
  const context = masterListContext();
  const current = () => !listUnmounted && context === masterListContext() && canMaintainStockAlert.value;
  stockAlertRead.cancel();
  stockAlertSettingsBusy.value = true;
  try {
    const result = await change();
    if (!current()) return;
    if (!result.ok) {
      stockAlertSettingsMessage.value = result.message;
      return;
    }
    editingAlert.value = undefined;
    stockAlertSettingsMessage.value = successMessage;
    void loadStockAlertSettings();
    if (current()) void reload();
  } finally {
    if (current()) stockAlertSettingsBusy.value = false;
  }
}

function editStockAlertSetting(setting: StockAlertSetting) {
  if (!stockAlertSettingsOpen.value || !canMaintainStockAlert.value || stockAlertSettingsBusy.value
    || !visibleStockAlertSettings.value.includes(setting)) return;
  editingAlert.value = setting;
  stockAlertSettingForm.productCode = setting.productCode;
  stockAlertSettingForm.warehouseCode = setting.warehouseCode;
  stockAlertSettingForm.safetyQty = setting.safetyQty;
  stockAlertSettingForm.maxQty = setting.maxQty ?? "";
}

async function removeStockAlertSetting(id: string) {
  const target = visibleStockAlertSettings.value.find((setting) => setting.id === id);
  if (!stockAlertSettingsOpen.value || !canMaintainStockAlert.value || stockAlertSettingsBusy.value || !target) return;
  await changeStockAlertSetting(() => deleteStockAlertSetting(target.id, target.version), "安全库存设置已删除");
}

async function saveCurrentPreset() {
  if (!isOperationLogList.value) {
    return;
  }
  const name = presetName.value.trim() || "未命名预设";
  const existing = operationLogPresets.value.find((preset) => preset.name === name && Boolean(preset.userName));
  const preset = {
    name,
    query: snapshotOperationLogQuery(),
    columnFilters: snapshotColumnFilters(),
    shared: true,
    isDefault: false
  };
  const response = await saveListPreset(props.listKey, preset);
  if (response.ok && response.data) {
    const savedPreset = response.data;
    operationLogPresets.value = existing
      ? operationLogPresets.value.map((item) => item.id === existing.id ? savedPreset : item)
      : [savedPreset, ...operationLogPresets.value];
    selectedPresetId.value = savedPreset.id;
    persistOperationLogPresets();
    presetMessage.value = "预设已保存";
    return;
  }
  const fallbackPreset: ListFilterPreset = {
    id: existing?.id ?? `operation-log-preset-${Date.now()}`,
    ...preset
  };
  operationLogPresets.value = existing
    ? operationLogPresets.value.map((item) => item.id === existing.id ? fallbackPreset : item)
    : [...operationLogPresets.value, fallbackPreset];
  selectedPresetId.value = fallbackPreset.id;
  persistOperationLogPresets();
  presetMessage.value = "预设已本机保存";
}

function applySelectedPreset() {
  const preset = operationLogPresets.value.find((item) => item.id === selectedPresetId.value);
  if (!preset) {
    return;
  }
  applyOperationLogPreset(preset);
  presetMessage.value = "预设已应用";
}

async function deleteSelectedPreset() {
  const preset = operationLogPresets.value.find((item) => item.id === selectedPresetId.value);
  if (!preset) {
    return;
  }
  if (preset.readOnly) {
    presetMessage.value = "系统预设不可删除";
    return;
  }
  if (!preset.id.startsWith("operation-log-preset-")) {
    const response = await deleteListPreset(props.listKey, preset.id);
    if (!response.ok) {
      presetMessage.value = response.message;
      return;
    }
  }
  operationLogPresets.value = operationLogPresets.value.filter((item) => item.id !== preset.id);
  selectedPresetId.value = "";
  presetName.value = "";
  persistOperationLogPresets();
  presetMessage.value = "预设已删除";
}

function snapshotOperationLogQuery(): Record<string, string> {
  return {
    keyword: query.keyword,
    terms: JSON.stringify(query.terms),
    module: query.module,
    action: query.action,
    operator: query.operator,
    targetType: query.targetType,
    actorType: query.actorType,
    scope: query.scope,
    dateFrom: query.dateFrom,
    dateTo: query.dateTo
  };
}

function applyProductionFilter(mode: keyof typeof trackingModes) {
  cancelExport();
  closeKitDemandSources();
  trackingMode.value=mode;
  kitTask.value=kitInput.value.trim();
  query.page=1;
  void reload();
}

function switchKitAnalysisMode(mode: KitAnalysisMode) {
  if (!isKitAnalysisList.value || kitAnalysisMode.value === mode) return;
  persistCurrentColumnFilters();
  saveColumnPreferences();
  closeKitDemandSources();
  cancelExport();
  closeColumnControls();
  reportSort.value = {};
  kitTask.value=kitInput.value="";
  kitAnalysisMode.value = mode;
  query.terms = [];
  query.keyword = "";
  query.status = "";
  query.page = 1;
  restoreCurrentColumnFilters();
  resetColumns();
  void reload();
}

function setKitOnlyShortage(checked: boolean) {
  if (!isKitAnalysisList.value) return;
  if (checked) columnFilters.status = { operator: "等于", value: "缺料" };
  else delete columnFilters.status;
  query.page = 1;
  void reload();
}

function isKitQuantityColumn(field: string) {
  return ["requiredQty", "netIssuedQty", "unissuedQty", "availableQty", "shortageQty",
    "loss", "lossShortage", "unreconciled", "supportedSets", "materialSets"].includes(field);
}

function openKitDemandSources(row: Record<string, unknown>) {
  if (!isKitAnalysisList.value || kitAnalysisMode.value !== "TASK" || loading.value || props.masterContextSwitching || !row.groupKey) return;
  kitSourceRow.value = row;
}

function closeKitDemandSources() {
  kitSourceRow.value = null;
}

const auditChoice = computed(() => activeAuditChoice(props.listKey, query.status, columnFilters));
function filterAudit(choice: AuditChoice) {
  if (!showAuditSwitch.value || documentBatchBusy.value || !canReadCurrentList.value || props.masterContextSwitching) return;
  selectAuditChoice(props.listKey, choice, query, columnFilters);
  submitQuery();
}

defineExpose({locateProduct(code:string) {
  if (!isProductMasterList.value) return;
  resetQuery(false);
  pinnedCategory.value = pinnedName.value = undefined;
  columnFilters.code = {operator:"等于", value:code};
  submitQuery();
}});

function submitQuery() {
  if (documentBatchBusy.value) return;
  if (isStockReport.value) committedKeyword = query.keyword;
  if (isOperationLogList.value) operationLogQueryRevision += 1;
  query.page = 1;
  reload();
}

function presetScopeLabel(preset: ListFilterPreset) {
  if (preset.userName) {
    return `本人:${preset.userName}`;
  }
  if (preset.roleCode) {
    const name = session.userRole.value;
    return preset.roleCode === session.userRoleCode.value && name && name !== preset.roleCode ? name : "权限用户组";
  }
  return "通用";
}

function columnFilterSnapshotKey() {
  return `${props.listKey}:${isDetailView.value ? "detail" : "header"}${isKitAnalysisList.value ? `:${kitAnalysisMode.value}` : ""}`;
}

function persistCurrentColumnFilters() {
  columnFilterSnapshots[columnFilterSnapshotKey()] = snapshotColumnFilters();
}

function restoreCurrentColumnFilters() {
  const defaults = isDetailView.value ? detailColumnsForList() : definition.value.columns;
  const allowedFields = new Set(defaults.map((column) => column.field));
  const saved = columnFilterSnapshots[columnFilterSnapshotKey()] ?? {};
  replaceColumnFilters(Object.fromEntries(Object.entries(saved).filter(([field]) => allowedFields.has(field))));
}

async function loadOperationLogPresets(applyDefault = false) {
  const serial = ++operationLogPresetLoadSerial;
  if (!isOperationLogList.value) {
    operationLogPresets.value = [];
    selectedPresetId.value = "";
    presetName.value = "";
    return;
  }
  const context = masterListContext();
  const revision = operationLogQueryRevision;
  const response = await fetchListPresets(props.listKey);
  if (serial !== operationLogPresetLoadSerial || context !== masterListContext() || !isOperationLogList.value) return;
  if (response.ok) {
    operationLogPresets.value = response.data;
    persistOperationLogPresets();
    if (applyDefault && revision === operationLogQueryRevision) {
      const defaultPreset = response.data.find((preset) => preset.isDefault);
      if (defaultPreset) {
        applyOperationLogPreset(defaultPreset, "默认预设已应用");
        return;
      }
      reload();
    }
    return;
  }
  try {
    operationLogPresets.value = JSON.parse(readPreference(operationLogPresetKey(), "jdy:operation-log-filter-presets") || "[]") as ListFilterPreset[];
  } catch {
    operationLogPresets.value = [];
  }
  if (applyDefault && revision === operationLogQueryRevision) {
    reload();
  }
}

function applyOperationLogPreset(preset: ListFilterPreset, message = "") {
  operationLogQueryRevision += 1;
  const previousScope = query.scope;
  const migrated = migratePresetStatusFilter(preset);
  Object.assign(query, {
    ...migrated.query,
    ...presetSearch(migrated.query),
    page: 1
  });
  query.scope = normalizeOperationLogScope(migrated.query.scope);
  replaceColumnFilters(migrated.columnFilters);
  filtersExpanded.value = true;
  selectedPresetId.value = preset.id;
  presetName.value = preset.name;
  presetMessage.value = message;
  if (query.scope === previousScope) {
    reload();
  }
}

function persistOperationLogPresets() {
  try {
    localStorage.setItem(operationLogPresetKey(), JSON.stringify(operationLogPresets.value));
  } catch { /* Keep presets available for this session. */ }
}

function operationLogPresetKey() {
  return "bld:operation-log-filter-presets";
}

function resetQuery(shouldReload = true) {
  if (shouldReload && documentBatchBusy.value) return;
  kitTask.value = "";
  kitInput.value = "";
  trackingMode.value = "all";
  committedKeyword = "";
  reportSort.value = {};
  if (isOperationLogList.value) operationLogQueryRevision += 1;
  const previousScope = query.scope;
  query.terms = [];
  query.keyword = "";
  query.status = defaultListStatus();
  const hadBranch = !!selectedProductCategory.value;
  selectedProductCategory.value = "";
  selectedProductName.value = "";
  if (hadBranch && isProductMasterList.value) void refreshNames();
  query.module = "";
  query.action = "";
  query.operator = "";
  query.targetType = "";
  query.actorType = "";
  query.scope = "current";
  query.dateFrom = "";
  query.dateTo = "";
  query.page = 1;
  replaceColumnFilters({});
  if (isKitAnalysisList.value) {
    closeKitDemandSources();
    filterDialogOpen.value = false;
    activeFilterColumn.value = null;
    persistCurrentColumnFilters();
  }
  presetMessage.value = "";
  if (shouldReload && (!isOperationLogList.value || query.scope === previousScope)) {
    reload();
  }
}

function defaultListStatus() {
  return props.listKey === "bom-list" ? "启用" : "";
}

function selectProductPreset(field: "category" | "name", value: string) {
  if (field === "category") {
    selectedProductCategory.value = value;
    if (!pendingProductRestore) void refreshNames();
  } else selectedProductName.value = value;
  query.page = 1;
  reload();
}

function migratePresetStatusFilter(preset: ListFilterPreset) {
  const querySnapshot = { ...preset.query };
  const columnFilterSnapshot: Record<string, TableColumnFilter> = { ...preset.columnFilters };
  const legacyStatus = String(querySnapshot.status ?? "").trim();
  if (legacyStatus && !columnFilterSnapshot.status) {
    columnFilterSnapshot.status = { operator: "等于", value: legacyStatus };
  }
  querySnapshot.status = "";
  querySnapshot.actorType = String(querySnapshot.actorType ?? "");
  querySnapshot.scope = normalizeOperationLogScope(querySnapshot.scope);
  return { query: querySnapshot, columnFilters: columnFilterSnapshot };
}

function normalizeOperationLogScope(scope: unknown): "current" | "platform" | "historical" {
  const normalized = String(scope ?? "current").trim().toLowerCase();
  if ((normalized === "platform" || normalized === "historical") && canViewOperationLogPlatformScopes.value) {
    return normalized;
  }
  return "current";
}

async function openOperationLogDetail(row: Record<string, unknown>) {
  const id = String(row.id ?? "").trim();
  if (!id) {
    return;
  }
  const serial = ++operationLogDetailSerial;
  const scope = query.scope;
  operationLogDetailOpen.value = true;
  operationLogDetailLoading.value = true;
  operationLogDetailMessage.value = "";
  operationLogDetail.value = null;
  logDetailQuery?.abort();
  const request=logDetailQuery=new AbortController();
  const current=()=>request===logDetailQuery && serial===operationLogDetailSerial && operationLogDetailOpen.value && scope===query.scope;
  try {
    const response=await readWithin(signal=>fetchOperationLogDetail(id,scope,signal),request.signal);
    if(!current()) return;
    if(!response.ok || !response.data) operationLogDetailMessage.value=response.message;
    else operationLogDetail.value=response.data;
  } catch {
    if(current()) operationLogDetailMessage.value="操作日志读取失败或超时，请重试。";
  } finally {
    if(request===logDetailQuery) {
      logDetailQuery=undefined;
      operationLogDetailLoading.value=false;
    }
  }
}

function closeOperationLogDetail() {
  logDetailQuery?.abort();
  logDetailQuery=undefined;
  operationLogDetailSerial += 1;
  operationLogDetailOpen.value = false;
  operationLogDetailLoading.value = false;
  operationLogDetailMessage.value = "";
  operationLogDetail.value = null;
}

function applyQueryBarDateRange(range: { from: string; to: string }) {
  if (documentBatchBusy.value) return;
  query.dateFrom = range.from;
  query.dateTo = range.to;
  submitQuery();
}

function toggleDetailView() {
  if (documentBatchBusy.value) return;
  if (activePendingTodo.value) return;
  persistCurrentColumnFilters();
  closeColumnControls();
  isDetailView.value = !isDetailView.value;
  saveDetailViewPreference();
  query.page = 1;
  selectedRows.value = [];
  restoreCurrentColumnFilters();
  resetColumns();
  reload();
}

function detailViewPreferenceKey() {
  return columnScope(`list-view:${props.listKey}`);
}

function loadDetailViewPreference() {
  try {
    isDetailView.value = !activePendingTodo.value && supportsDetailView.value && localStorage.getItem(detailViewPreferenceKey()) === "detail";
  } catch {
    isDetailView.value = false;
  }
}

function saveDetailViewPreference() {
  try { localStorage.setItem(detailViewPreferenceKey(), isDetailView.value ? "detail" : "header"); } catch { /* session only */ }
}

function changePageSize(event: Event) {
  if (documentBatchBusy.value) return;
  query.pageSize = Number((event.target as HTMLSelectElement).value);
  if (isStockReport.value) reloadFromFirstPage();
  else submitQuery();
}

function goPage(page: number) {
  if (documentBatchBusy.value) return;
  query.page = page;
  reload();
}

function handleListAction(actionKey: string) {
  if (documentBatchBusy.value) return;
  const action = [...listToolbarActions.value, ...listMoreActions.value].find(item => item.key === actionKey);
  if (!action || action.visible === false || action.enabled === false) return;
  if (isMasterList.value && (masterMaintenance.busy.value || props.masterContextSwitching)) return;
  if (isMasterList.value && ["audit", "reverse", "enable", "disable", "batchDelete"].includes(actionKey)
    && !masterMaintenance.canStart.value) return;
  if (actionKey === "create") {
    openCreateDialog();
    return;
  }
  if (actionKey === "batchAttributes") {
    batchProducts.value=selectedRows.value.map(({id,version})=>({id,version}));
    return;
  }
  if (actionKey === "stockAlertSettings") {
    void openStockAlertSettings();
    return;
  }
  if (actionKey === "edit") {
    openEditDialog();
    return;
  }
  if (actionKey === "copy") {
    openCopyDialog();
    return;
  }
  if (actionKey === "audit") {
    void submitMasterAudit(true);
    return;
  }
  if (actionKey === "reverse") {
    void submitMasterAudit(false);
    return;
  }
  if (actionKey === "enable") {
    if (isBomList.value) {
      void submitBomStatus(true);
      return;
    }
    void submitMasterStatus(true);
    return;
  }
  if (actionKey === "disable") {
    if (isBomList.value) {
      void submitBomStatus(false);
      return;
    }
    void submitMasterStatus(false);
    return;
  }
  if (actionKey === "bomStatusFilter") {
    toggleBomStatusFilter();
    return;
  }
  if (actionKey === "batchAudit") {
    confirmAction("审核");
    return;
  }
  if (actionKey === "batchReverse") {
    confirmAction("反审核");
    return;
  }
  if (actionKey === "pushSalesOut") {
    pushDownSalesOut();
    return;
  }
  if (actionKey === "pushPurchaseIn") {
    pushDownPurchaseIn();
    return;
  }
  if (actionKey === "batchClose") {
    confirmAction("关闭");
    return;
  }
  if (actionKey === "batchUnclose") {
    confirmAction("反关闭");
    return;
  }
  if (actionKey === "batchFreeze") {
    confirmAction("冻结");
    return;
  }
  if (actionKey === "batchUnfreeze") {
    confirmAction("解冻");
    return;
  }
  if (actionKey === "batchVoid") {
    confirmAction("作废");
    return;
  }
  if (actionKey === "refresh") {
    void refreshFromToolbar();
    return;
  }
  if (actionKey === "importData") {
    emit("openMasterDataImport", { listKey: props.listKey });
    return;
  }
  if (actionKey === "export") {
    void exportCurrentList();
    return;
  }
  if (actionKey === "batchDelete") {
    confirmAction("删除");
    return;
  }
}

function isStatusColumn(key: string) {
  return ["status", "auditStatus", "closeStatusLabel", "frozenStatusLabel", "voidStatus", "issueStatus", "completionStatus", "validStatus", "outStatus", "inStatus"].includes(key);
}

function confirmAction(action: string) {
  if (documentBatchBusy.value) return;
  if (!isMasterList.value && !canSubmitDocumentAction(action)) return;
  pendingDocumentContext = masterListContext();
  pendingAction.value = action;
  pendingReason.value = "";
  pendingVoidPassword.value = "";
  pendingActionMessage.value = "";
  pendingVoidUsername.value = "admin";
}

function canSubmitDocumentAction(action: string) {
  if (listUnmounted) return false;
  const states: Record<string, boolean> = {
    "审核": canBatchAudit.value, "反审核": canBatchReverse.value,
    "关闭": canBatchClose.value, "反关闭": canBatchUnclose.value,
    "冻结": canBatchFreeze.value, "解冻": canBatchUnfreeze.value,
    "作废": canBatchVoid.value, "删除": canBatchDelete.value
  };
  return states[action] === true;
}

async function submitPendingAction() {
  if (documentBatchBusy.value) return;
  const action = pendingAction.value;
  if (!isMasterList.value && (pendingDocumentContext !== masterListContext() || !canSubmitDocumentAction(action))) {
    closePendingAction();
    batchMessage.value = "权限、账套或单据状态已变化，请重新选择操作。";
    return;
  }
  pendingActionAttempt.value++;
  pendingActionMessage.value = "";
  const reason = pendingReason.value.replace(/^[\s\u001c-\u001f\u200b-\u200d]+|[\s\u001c-\u001f\u200b-\u200d]+$/gu, "");
  if (pendingActionRequiresReason.value && (!reason || reason.length > 1000)) {
    pendingActionMessage.value = reason.length>1000 ? "操作原因最多1000字。" : "请填写操作原因。";
    return;
  }
  if (action === "作废" && (!pendingVoidUsername.value.trim() || !pendingVoidPassword.value)) {
    pendingActionMessage.value = "作废需要当前账号和密码确认。";
    return;
  }
  const voidUsername = pendingVoidUsername.value.trim();
  const voidPassword = pendingVoidPassword.value;
  const type = purchaseBatchType.value;
  if (action==="删除" && !isMasterList.value) {
    const targetType=type ?? singleDocumentType();
    const selected=new Set(selectedUniqueBillRows.value.map(row=>String(row.billNo)));
    const dirty=useTabStore().tabs.value.some(tab=>tab.documentType===targetType && tab.dirty && tab.billNo && selected.has(tab.billNo));
    if (dirty && !await appFeedback.confirm({ title: "确认操作", message: "所选单据中有未保存的编辑。删除后这些内容仅保留在只读页签中，确认继续删除？", danger: true })) return;
    if (documentBatchBusy.value || listUnmounted || pendingAction.value !== action ||
        pendingDocumentContext !== masterListContext() || !canSubmitDocumentAction(action) ||
        selected.size !== selectedUniqueBillRows.value.length ||
        selectedUniqueBillRows.value.some(row => !selected.has(String(row.billNo)))) return;
  }
  if (!isMasterList.value && type && purchaseBatchActions[action]) {
    const context = masterListContext();
    const targets = selectedUniqueBillRows.value.map(row => {
      const billNo = String(row.billNo);
      return { billNo, ...purchaseMutation(type, billNo) };
    });
    if ((type === "productionPlan" || type === "productionTask") && action === "审核") {
      if (!session.accountSetId.value || props.masterContextSwitching || !targets.length || targets.length > 100
        || selectedUniqueBillRows.value.some(row => typeof row.version === "number" && !Number.isSafeInteger(row.version))
        || targets.some(target => !target.documentId?.trim() || !/^(0|[1-9]\d{0,18})$/.test(target.expectedVersion ?? "")
          || BigInt(target.expectedVersion!) > 9223372036854775807n)) {
        pendingActionMessage.value = "请在当前账套刷新后选择最多 100 张版本有效的单据。";
        return;
      }
    }
    const serial = ++batchSerial;
    const controller = batchController = new AbortController();
    documentBatchBusy.value = true;
    try {
      const result = await runListWrite(listOwner, () => purchaseBatch(type, purchaseBatchActions[action], targets, reason, voidUsername, voidPassword, controller.signal),
        result => { if (result.ok) publishBatch(type,purchaseBatchActions[action],targets.map(t=>t.billNo)); });
      if (serial !== batchSerial || listUnmounted || context !== masterListContext()) return;
      if (result.ok) selectedRows.value=[];
      batchMessage.value = result.ok ? `已${action} ${targets.length} 张单据。`
        : result.status >= 400 && result.status < 500 ? `批量${action}已回滚，整批未修改。${result.message}`
        : `批量${action}结果未确认，请刷新核对后再操作。`;
    } catch {
      if (serial !== batchSerial || listUnmounted || context !== masterListContext()) return;
      batchMessage.value = `批量${action}结果未确认，请刷新核对后再操作。`;
    } finally {
      if (serial === batchSerial) {
        batchController = undefined;
        documentBatchBusy.value = false;
        closePendingAction();
      }
    }
    await refreshInPlace();
    return;
  }
  closePendingAction();
  if (action === "审核") {
    await submitBatchAudit();
    return;
  }
  if (action === "反审核") {
    await submitBatchReverse();
    return;
  }
  if (["关闭", "反关闭", "冻结", "解冻"].includes(action)) {
    await submitBatchLifecycle(action, reason);
    return;
  }
  if (action === "作废") {
    await submitBatchVoid(reason, voidUsername, voidPassword);
    return;
  }
  if (action === "删除") {
    await submitBatchDelete();
    return;
  }
  batchMessage.value = `${action}未找到可执行的批量处理，请刷新后重试。`;
}

function closePendingAction() {
  if (documentBatchBusy.value) return;
  pendingDocumentContext = "";
  pendingAction.value = "";
  pendingReason.value = "";
  pendingVoidUsername.value = "";
  pendingVoidPassword.value = "";
  pendingActionMessage.value = "";
}

function auditMutation(type:string,row:Record<string,unknown>,account:string) {
  const raw = row.version;
  if (typeof raw !== "string" && !Number.isSafeInteger(raw)) return;
  const version = String(raw);
  if (!/^(0|[1-9][0-9]{0,18})$/.test(version) || BigInt(version) > 9223372036854775807n) return;
  if (type.startsWith("stockCount")) {
    const documentId = row.documentId ?? row.id;
    if (typeof documentId !== "string") return;
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(documentId) || !account) return;
    return {documentId,version,expectedAccountSetId:account};
  }
  if (["salesOrder","salesQuote","deliveryNotice","salesOut","stockTransfer"].includes(type)) return {expectedVersion:version};
}
function purchaseMutation(type:string,billNo:string) {
  if (!type.startsWith("purchase") && !["salesQuote","deliveryNotice","salesOut","stockTransfer","productionPlan","productionTask","materialIssue","materialReturn","materialScrap","productIn"].includes(type)) return undefined;
  const row = selectedUniqueBillRows.value.find(item => item.billNo === billNo);
  return { documentId: String(row?.documentId ?? row?.id ?? ""), expectedVersion: String(row?.version ?? "") };
}

// Plans have only the atomic batch endpoint in this list.
function singleDocumentType() {
  const type = documentActionTypeByListKey[props.listKey];
  return type === "productionPlan" ? undefined : type;
}

async function submitBatchAudit() {
  if (canBatchAudit.value) await runAuditBatch("audit");
}
async function submitBatchReverse() {
  if (canBatchReverse.value) await runAuditBatch("reverse");
}
async function runAuditBatch(action:"audit"|"reverse") {
  const type=singleDocumentType();
  const account=session.accountSetId.value;
  if (documentBatchBusy.value || !type || !account) return;
  const context=masterListContext();
  const targets=selectedUniqueBillRows.value.map(row=>({no:reviewNumber(row),mutation:auditMutation(type,row,account)}));
  const numbers=targets.map(t=>t.no);
  if (!numbers.length || numbers.some(no=>!no)) return;
  if (type === "salesOrder" && targets.some(target => !target.mutation)) {
    batchMessage.value = "销售订单缺少有效版本，请刷新列表后重新勾选。";
    return;
  }
  const serial=++batchSerial;
  const controller=batchController=new AbortController();
  const current=()=>serial===batchSerial && !listUnmounted && context===masterListContext() && account===session.accountSetId.value;
  documentBatchBusy.value=true;
  try {
    const results=await runListWrite(listOwner,()=>Promise.all(targets.map(async ({no,mutation})=>{
      // Stock counts require a real header UUID even when the list only supplies a composite line key.
      if (!mutation && type.startsWith("stockCount")) {
        const detail=await previewDocument(type,no,controller.signal,account);
        if (!current() || detail?.head.status!==(action==="audit"?"DRAFT":"AUDITED"))
          return {ok:false,message:"单据状态已变化，请刷新核对"};
        mutation=auditMutation(type,detail.head,account);
        if (!mutation) return {ok:false,message:"缺少有效单据版本，请刷新核对"};
      }
      return action==="audit" ? auditDocument(type,no,mutation,account) : reverseDocument(type,no,mutation);
    })),results=>publishBatch(type,action,numbers.filter((_,index)=>results[index].ok)));
    if (!current()) return;
    const failed=failedBills(numbers,results);
    selectedRows.value=selectedRows.value.filter(row=>failed.has(reviewNumber(row)));
    const label=action==="audit"?"审核":"反审核";
    batchMessage.value=failed.size
      ? label+"完成 "+(numbers.length-failed.size)+"/"+numbers.length+"，失败："+[...failed].map(([no,reason])=>no+" · "+reason).join("；")
      : "已"+label+" "+numbers.length+" 张单据。";
    await refreshInPlace();
  } finally {
    if (serial===batchSerial) {
      batchController=undefined;
      documentBatchBusy.value=false;
    }
  }
}

async function submitBatchLifecycle(action: string, reasonInput: string) {
  if (!canSubmitDocumentAction(action)) return;
  const context = masterListContext();
  const type = singleDocumentType();
  const actionMap = {
    "关闭": "close",
    "反关闭": "unclose",
    "冻结": "freeze",
    "解冻": "unfreeze"
  } as const;
  const apiAction = actionMap[action as keyof typeof actionMap];
  const targets = selectedUniqueBillRows.value.map((row) => String(row.billNo));
  if (!type || !apiAction || targets.length === 0) {
    batchMessage.value = `请选择可${action}的单据。`;
    return;
  }
  const reason = reasonInput || `列表批量${action}`;
  const results = await runListWrite(listOwner, () => Promise.all(targets.map((billNo) => lifecycleDocument(type, billNo, apiAction, reason, purchaseMutation(type, billNo)))),
    results => { publishBatch(type,apiAction,targets.filter((_,index)=>results[index].ok)); });
  if (listUnmounted || context !== masterListContext()) return;
  const failed = results.filter((result) => !result.ok);
  batchMessage.value = failed.length
    ? `${action}完成 ${targets.length - failed.length}/${targets.length}，失败：${failed[0]?.message || "请检查单据状态"}`
    : `已${action} ${targets.length} 张单据。`;
  await refreshInPlace();
}

async function submitBatchVoid(reason: string, username: string, password: string) {
  if (!canBatchVoid.value) return;
  const context = masterListContext();
  const type = singleDocumentType();
  const targets = selectedUniqueBillRows.value.map((row) => String(row.billNo));
  if (!type || targets.length === 0) {
    batchMessage.value = "请选择可作废的草稿单据。";
    return;
  }
  const payload = {
    reason,
    username,
    password
  };
  const results = await runListWrite(listOwner, () => Promise.all(targets.map((billNo) => voidDocumentHardened(type, billNo, payload, purchaseMutation(type, billNo)))),
    results => { publishBatch(type,"void",targets.filter((_,index)=>results[index].ok)); });
  if (listUnmounted || context !== masterListContext()) return;
  const failed = results.filter((result) => !result.ok);
  batchMessage.value = failed.length
    ? `作废完成 ${targets.length - failed.length}/${targets.length}，失败：${failed[0]?.message || "请检查账号密码或下游约束"}`
    : `已作废 ${targets.length} 张单据。`;
  await refreshInPlace();
}

async function submitBatchDelete() {
  if (isMasterList.value) {
    await submitMasterDelete();
    return;
  }
  if (!canBatchDelete.value) return;
  const context = masterListContext();
  const type = singleDocumentType();
  const targets = selectedUniqueBillRows.value
    .filter(isDraftBillStatus)
    .map((row) => String(row.billNo ?? ""))
    .filter(Boolean);
  if (!type || targets.length === 0) {
    batchMessage.value = "请选择可删除的草稿单据。";
    return;
  }
  const results = await runListWrite(listOwner, () => Promise.all(targets.map((billNo) => deleteDocument(type, billNo, purchaseMutation(type, billNo)))),
    results => { publishBatch(type,"delete",targets.filter((_,i)=>results[i].ok)); });
  if (listUnmounted || context !== masterListContext()) return;
  const failed = results.filter((result) => !result.ok);
  batchMessage.value = failed.length
    ? `删除完成 ${targets.length - failed.length}/${targets.length}，失败：${failed[0]?.message || "只有草稿单据可以删除"}`
    : `已删除 ${targets.length} 张草稿单据。`;
  await refreshInPlace();
}

function isAuditedRow(row: Record<string, unknown>) {
  return isAuditedBillStatus(row);
}

function isAuditedMasterRow(row: Record<string, unknown> | undefined) {
  return isMasterDataAudited(row?.auditStatus);
}

function hasPositiveQuantity(value: unknown) {
  const normalized = typeof value === "string" ? value.replace(/,/g, "").trim() : value;
  const quantity = Number(normalized ?? 0);
  return Number.isFinite(quantity) && quantity > 0;
}

function pushDownSalesOut() {
  const row = selectedRows.value[0];
  if (canPushDownSalesOut.value && row) {
    emit("pushDownSalesOut", row);
  }
}

function pushDownPurchaseIn() {
  const row = selectedRows.value[0];
  if (canPushDownPurchaseIn.value && row) {
    emit("pushDownPurchaseIn", row);
  }
}

function navigationBills() {
  return sequenceForOpen(projectedBills.value, displayedRows.value, !!pageFilterLabels.value, isBomList.value);
}

watch([pageFilterLabels, displayedRows], ([filters]) => {
  if (!filters || (!isOpenableListRecord.value && !isBomList.value)) return;
  projectionRequest?.abort();
  projectedBills.value = undefined;
  setSequence?.(openableDocumentType.value || props.listKey, canReadCurrentList.value ? navigationBills() : []);
});

function openTaskParent(row:Record<string,unknown>, parentLineNo:number) {
  if (canReadCurrentList.value && parentLineNo)
    emit("createListRecord",{listKey:"production-task-form-list",row:{billNo:row.billNo,parentLineNo}});
}
function openParent(row: Record<string,unknown>, event:Event) {
  const input = event.target as HTMLSelectElement;
  openTaskParent(row,Number(input.value));
  input.value = "";
}
function openDocument(row: Record<string, unknown>) {
  if (!canReadCurrentList.value) return;
  if (openableDocumentType.value) {
    setSequence?.(openableDocumentType.value, navigationBills());
    emit("openDocument", { type: openableDocumentType.value, row });
    return;
  }
  if (canOpenListRecord(props.listKey)) {
    setSequence?.(props.listKey, navigationBills());
    emit("createListRecord", { listKey: props.listKey, row });
  }
}

function isOpenableMasterCodeColumn(columnKey: string) {
  return (isMasterList.value || isBomList.value)
    && (columnKey === "code" || (props.listKey === "product-name-list" && columnKey === "name"));
}

function openMasterRecord(row: Record<string, unknown>) {
  if (!canReadCurrentList.value) return;
  if (isMasterList.value && (masterMaintenance.busy.value || props.masterContextSwitching)) return;
  if (isBomList.value) {
    setSequence?.(props.listKey, navigationBills());
    emit("createListRecord", { listKey: props.listKey, row });
    return;
  }
  if (isMasterList.value) {
    emit("viewMasterData", { listKey: props.listKey, row });
  }
}

function openCreateDialog() {
  if (!supportsCreateCurrentList.value || !canMaintainCurrentList.value) return;
  if (isMasterList.value && (masterMaintenance.busy.value || props.masterContextSwitching)) return;
  if (isMasterList.value) {
    emit("createMasterData", { listKey: props.listKey });
    return;
  }
  if (canCreateListRecord(props.listKey)) {
    emit("createListRecord", { listKey: props.listKey });
    return;
  }
  if (openableDocumentType.value) {
    emit("createDocument", { type: openableDocumentType.value });
  }
}

function canCreateListRecord(listKey: string) {
  return [
    "purchase-requisition-list",
    "bom-list",
    "production-plan-list",
    "production-task-form-list",
    "outsourcing-work-order-list",
    "outsourcing-issue-list",
    "outsourcing-receipt-list",
    "outsourcing-return-list",
    "outsourcing-scrap-list",
  ].includes(listKey);
}

function canOpenListRecord(listKey: string) {
  return [
    "purchase-requisition-list",
    "production-plan-list",
    "production-task-form-list",
    "outsourcing-work-order-list",
    "outsourcing-issue-list",
    "outsourcing-receipt-list",
    "outsourcing-return-list",
    "outsourcing-scrap-list",
  ].includes(listKey);
}

function openEditDialog() {
  const row = selectedRows.value[0];
  if (masterMaintenance.canEditSelected.value && row) {
    emit("editMasterData", { listKey: props.listKey, row });
  }
}

function openCopyDialog() {
  if (!canMaintainCurrentList.value) return;
  if (isMasterList.value && (masterMaintenance.busy.value || props.masterContextSwitching)) return;
  const row = selectedRows.value[0];
  if (isBomList.value && row) {
    emit("createListRecord", { listKey: props.listKey, row, mode: "copy" });
    return;
  }
  if (canCopyMasterRecord.value && row) {
    emit("copyMasterData", { listKey: props.listKey, row });
  }
}

async function submitMasterAudit(audit: boolean) {
  const context = masterListContext();
  const result = await masterMaintenance.submitAudit(audit);
  if (context === masterListContext()) batchMessage.value = result.message;
}

async function submitMasterStatus(enabled: boolean) {
  const context = masterListContext();
  const result = await masterMaintenance.submitStatus(enabled);
  if (context === masterListContext()) batchMessage.value = result.message;
}

async function submitBomStatus(enabled: boolean) {
  if (selectedBomRows.value.length !== 1) {
    batchMessage.value = "BOM 启用/停用一次只能操作一条。";
    return;
  }
  const targets = selectedBomRows.value
    .filter((row) => enabled ? !isBomRowEnabled(row) : isBomRowEnabled(row))
    .filter(row => row.id && row.revision);
  if (!targets.length) {
    batchMessage.value = enabled ? "请选择已停用 BOM 再启用。" : "请选择启用 BOM 再停用。";
    return;
  }
  const context=masterListContext();
  const results = await runListWrite(listOwner, () => Promise.all(targets.map(row => setBomEnabled(String(row.id), String(row.revision), enabled))),
    results => { publishBatch("bom","validity",targets.filter((_,i)=>results[i].ok).map(row=>String(row.id))); });
  if (listUnmounted || context!==masterListContext()) return;
  const failed = results.filter((result) => !result.ok);
  batchMessage.value = failed.length
    ? `${enabled ? "启用" : "停用"}完成 ${targets.length - failed.length}/${targets.length}，失败：${failed[0]?.message || "请检查 BOM 状态"}`
    : `已${enabled ? "启用" : "停用"} ${targets.length} 条 BOM。${results[0]?.data?.warning ?? ""}`;
  await refreshInPlace();
}

function isBomRowEnabled(row: Record<string, unknown>) {
  return row.enabled === true;
}

async function submitMasterDelete() {
  const context = masterListContext();
  const result = await masterMaintenance.submitDelete();
  if (context === masterListContext()) batchMessage.value = result.message;
  return result.ok;
}

function toggleBomStatusFilter() {
  if (!isBomList.value) {
    return;
  }
  query.status = query.status === "禁用" ? "启用" : "禁用";
  query.page = 1;
  reload();
}

function listColumnByKey(key: string) {
  return columns.value.find((column) => column.field === key) ?? {
    field: key,
    title: key,
    width: 120,
    visible: true
  };
}

function listCellTitle(row: Record<string, unknown>, column: TableCoreColumn) {
  if (column.key === "__selection") {
    return undefined;
  }
  if (isOperationLogList.value && column.key === "status")
    return resolveStatus(row.success === true ? "job.SUCCESS" : row.success === false ? "job.FAILED" : "doc.UNKNOWN").label;
  if (isStatusColumn(column.key)) {
    const label = documentLifecycleStatusLabelForRow(row, column.key, documentListType);
    const hint = column.key === "status" && deliveryDetailHint(props.listKey, isDetailView.value);
    return hint ? label + " · " + hint : label;
  }
  return String(cellValue(row, listColumnByKey(column.key)));
}

function startListColumnMouseDrag(column: TableCoreColumn, event: MouseEvent) {
  const listColumn = columns.value.find((item) => item.field === column.key);
  if (listColumn) {
    columnReorder.start(listColumn, event);
  }
}

function openListColumnFilter(column: TableCoreColumn, event: MouseEvent) {
  if (documentBatchBusy.value) return;
  const listColumn = columns.value.find((item) => item.field === column.key);
  if (listColumn) {
    openColumnFilter(listColumn, event);
    activeFilterValue.value = filterText(listColumn.field, activeFilterValue.value);
  }
}

function finishListColumnResize({ column, width }: { column: TableCoreColumn; width: number }) {
  const target = columns.value.find((item) => item.field === column.key);
  if (target) {
    target.width = Math.max(target.minWidth ?? 70, width);
    target.manualWidth = true;
    saveColumnPreferences();
  }
}

function afterColumnFilterChange(fields: string[] = [activeFilterColumn.value?.field ?? ""]) {
  if (documentBatchBusy.value) return;
  if (isStockReport.value) return reloadFromFirstPage();
  if (fields.some(field => !isPageFilterField(field))) {
    submitQuery();
    return;
  }
  // Page-only filters must stay on the page where they were applied.
  cancelExport();
  exportMessage.value = "";
  selectedRows.value = [];
}

function removeColumnFilters(fields: string[]) {
  if (documentBatchBusy.value) return;
  if (!fields.length) return;
  for (const field of fields) delete columnFilters[field];
  afterColumnFilterChange(fields);
}

function clearPageFilters() {
  removeColumnFilters(listFilters.value.page.map(([field]) => field));
}

function clearListFilters() {
  removeColumnFilters(Object.keys(columnFilters));
}

function clearHiddenFilters() {
  removeColumnFilters(columns.value.filter(c => !c.visible && isFilterActive(c.field)).map(c => c.field));
}

function closeColumnSettings() {
  columns.value = normalizeListColumns(columnDraft.value);
  clearHiddenFilters();
  saveColumnPreferences();
  columnDialogOpen.value = false;
}

function resetColumnsToDefault() {
  columnDialogOpen.value = false;
  try { localStorage.removeItem(columnPreferenceKey()); } catch { /* session only */ }
  columns.value = normalizeListColumns(defaultColumnsForCurrentView());
  clearHiddenFilters();
}

function columnPreferenceKey() {
  return columnScope(`list-columns:${columnPreferenceVersion}:${columnFilterSnapshotKey()}`);
}

function loadColumnPreferences(): ListColumn[] {
  return loadStoredColumnPreferences(columnPreferenceKey());
}

function saveColumnPreferences() {
  saveStoredColumnPreferences(columnPreferenceKey(), columns.value);
}

function normalizeListRow(row: Record<string, unknown>) {
  if ((row.billNo == null || row.billNo === "") && typeof row.bill_no === "string") {
    return { ...row, billNo: row.bill_no };
  }
  return row;
}

</script>

<style scoped>
:where(.stock-alert-settings-form fieldset) { display: contents; }
.kit-analysis-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.kit-analysis-controls form input { width: 122px; height: 28px; border: 0; border-bottom: 1px solid #bbc8d7; border-radius: 0; }
.kit-analysis-controls form button { height: 28px; min-height: 28px; padding-inline: 9px; }
.kit-analysis-controls .view-pair button { white-space: nowrap; }
.kit-analysis-mode-buttons button:focus-visible { outline: 2px solid #1767b6; outline-offset: 2px; }
.kit-shortage-filter { display: inline-flex; align-items: center; gap: 7px; color: #34465d; font-size: 13px; }
.kit-shortage-filter input { width: 15px; height: 15px; margin: 0; }
.kit-analysis-controls details { cursor: pointer; margin: 0; color: var(--uc-muted); font-size: 12px; line-height: 1.65; }
</style>
