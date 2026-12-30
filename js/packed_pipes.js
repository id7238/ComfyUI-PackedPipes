import { app } from "../../scripts/app.js";

const PACKER_NODE_TYPE = 'PipePacker';
const PACKER_NODE_INPUTS_LIMIT = 16;
const PACKER_SYNC_BUTTON_CAPTION = "Sync Unpackers";
const PACKER_NAMING_OPTION_CAPTION = "Keep input names";
const UNPACKER_NODE_TYPE = 'PipeUnpacker';
const PACKED_PIPE_TYPE = 'PACKED_PIPE';
const PACKED_PIPE_TYPE_COLOR = '#8b008b';
const REROUTE_NODE_TYPE = 'Reroute';
const NODE_DEFAULT_WIDTH = 260;

class PackedPipesNode {

    constructor(node) {
        this.node = node;
    }

    static getSubgraphNodesMap() {
        const subgraphsParentNodesMap = new Map();

        const buildSubgraphsNodesMap = (graph) => {
            if (graph.nodes && graph.nodes.length > 0) {
                const subgraphNodes = graph.nodes.filter((node) => node.isSubgraphNode());
                subgraphNodes.forEach((subgraphNode) => {
                    subgraphsParentNodesMap.set(subgraphNode.subgraph.id, subgraphNode);
                    buildSubgraphsNodesMap(subgraphNode.subgraph);
                });
            }
        }

        buildSubgraphsNodesMap(app.graph);

        return subgraphsParentNodesMap;
    }

    static getInputNode(node, slot, subgraphNodes = PackedPipesNode.getSubgraphNodesMap()) {
        const pathElements = [];
        const getOriginNode = (graph, link) => {
            if (link) {
                const originNode = graph.getNodeById(link.origin_id);
                if (originNode && !originNode.isSubgraphNode()) {
                    pathElements.push({link: link, slot: originNode.outputs[link.origin_slot]});
                    if (originNode.type === REROUTE_NODE_TYPE) {
                        // Uncomment to change the Rerouter's input slot data type.
                        //pathElements.push({link: link, slot: originNode.inputs[0]});
                        return getOriginNode(originNode.graph, graph.getLink(originNode.inputs[0].link));
                    }
                    return {node: originNode, slot: link.origin_slot, path: pathElements};
                } else if (!originNode && link.origin_id === graph.inputNode?.id) {
                    const parentSubgraphNode = subgraphNodes.get(graph.id);
                    const linkId = parentSubgraphNode.inputs[link.origin_slot].link;
                    const subgraphLink = parentSubgraphNode.graph.getLink(linkId);
                    if (subgraphLink) {
                        pathElements.push({link: link, slot: graph.inputs[link.origin_slot]});
                        pathElements.push({link: subgraphLink, slot: parentSubgraphNode.inputs[link.origin_slot]});
                        return getOriginNode(parentSubgraphNode.graph, subgraphLink);
                    }
                } else if (originNode && originNode.isSubgraphNode()) {
                    const linkId = originNode.subgraph.outputs[link.origin_slot].linkIds[0];
                    const subgraphLink = originNode.subgraph.getLink(linkId);
                    pathElements.push({link: link, slot: originNode.outputs[link.origin_slot]});
                    pathElements.push({link: subgraphLink, slot: originNode.subgraph.outputs[link.origin_slot]});
                    return getOriginNode(originNode.subgraph, subgraphLink);
                }
            }
        }

        return getOriginNode(node.graph, node.graph?.getLink(node.inputs[slot].link), node.inputs[slot]);
    }

    static getOutputNodes(node, slot, subgraphNodes = PackedPipesNode.getSubgraphNodesMap()) {
        const result = [];

        const getTargetNodes = (graph, link) => {
            const targetNode = graph.getNodeById(link.target_id);
            if (targetNode && !targetNode.isSubgraphNode()) {
                result.push({node: targetNode, link: link});
            } else if (!targetNode && link.target_id === graph.outputNode?.id) {
                const parentSubgraphNode = subgraphNodes.get(graph.id);
                parentSubgraphNode.outputs[link.target_slot].links?.forEach(linkId => {
                    getTargetNodes(parentSubgraphNode.graph, parentSubgraphNode.graph.getLink(linkId));
                });
            } else if (targetNode && targetNode.isSubgraphNode()) {
                targetNode.subgraph.inputs[link.target_slot].linkIds.forEach(linkId => {
                    getTargetNodes(targetNode.subgraph, targetNode.subgraph.getLink(linkId));
                });
            }
        }

        node.outputs[slot]?.links?.forEach(linkId => {
            const link = node.graph.getLink(linkId);
            getTargetNodes(node.graph, link);
        });

        return result;
    }

    static getSlotMenuOptions(node, slotInfo) {
        const slot = slotInfo.input || slotInfo.output;
        if (!slot) {
            return [];
        }

        const options = [];
        const isInput = Boolean(slotInfo.input);
        const hasLinks = isInput ? slot.link != null : Boolean(slot.links?.length);

        if (hasLinks) {
            options.push({
                content: "Disconnect Links",
                callback: () => {
                    node.graph?.beforeChange();
                    if (isInput) {
                        node.disconnectInput(slotInfo.slot);
                    } else {
                        node.disconnectOutput(slotInfo.slot);
                    }
                    node.graph?.afterChange();
                    app.canvas?.setDirty(true, true);
                }
            });
        }

        if (!slot.nameLocked && !slotInfo.input?.widget) {
            options.push({
                content: "Rename Slot",
                slot: slotInfo,
                callback: (item, menuOptions) => {
                    // In English locale LiteGraph's built-in handler already opened the rename dialog.
                    if (item?.content === "Rename Slot" && document.querySelector(".graphdialog")) {
                        return;
                    }
                    const targetSlot = isInput
                        ? node.getInputInfo?.(slotInfo.slot) ?? node.inputs?.[slotInfo.slot]
                        : node.getOutputInfo?.(slotInfo.slot) ?? node.outputs?.[slotInfo.slot];
                    if (!targetSlot || !app.canvas?.createDialog) {
                        return;
                    }
                    const dialog = app.canvas.createDialog(
                        "<span class='name'>Name</span><input autofocus type='text'/><button>OK</button>",
                        menuOptions
                    );
                    const inputEl = dialog.querySelector("input");
                    if (!inputEl) {
                        return;
                    }
                    inputEl.value = targetSlot.label || "";
                    const applyRename = () => {
                        if (!node.graph) {
                            dialog.close();
                            return;
                        }
                        node.graph.beforeChange();
                        if (inputEl.value) {
                            targetSlot.label = inputEl.value;
                            app.canvas.setDirty(true);
                        }
                        dialog.close();
                        node.graph.afterChange();
                    };
                    dialog.querySelector("button")?.addEventListener("click", applyRename);
                    inputEl.addEventListener("keydown", (event) => {
                        dialog.is_modified = true;
                        if (event.key === "Escape") {
                            dialog.close();
                        } else if (event.key === "Enter") {
                            applyRename();
                        } else if (event.target.localName !== "textarea") {
                            return;
                        }
                        event.preventDefault();
                        event.stopPropagation();
                    });
                    inputEl.focus();
                }
            });
        }

        if (slot.removable) {
            options.push(null);
            options.push(
                slot.locked
                    ? "Cannot remove"
                    : {
                        content: "Remove Slot",
                        slot: slotInfo,
                        className: "danger",
                        callback: () => {
                            if (!node.graph) {
                                return;
                            }
                            // Guard against double-removal when LiteGraph's built-in handler already ran (e.g. English locale).
                            const currentSlot = isInput
                                ? node.inputs?.[slotInfo.slot]
                                : node.outputs?.[slotInfo.slot];
                            if (currentSlot !== slot) {
                                return;
                            }
                            node.graph.beforeChange();
                            if (isInput) {
                                node.removeInput(slotInfo.slot);
                            } else {
                                node.removeOutput(slotInfo.slot);
                            }
                            node.graph.afterChange();
                        }
                    }
            );
        }

        if (node.getExtraSlotMenuOptions) {
            options.push(...node.getExtraSlotMenuOptions(slotInfo));
        }

        return options;
    }
}

class PackerNode extends PackedPipesNode {

    widgets = {
        syncBtn: null,
        namingCbx: null
    };

    constructor(node) {
        super(node);

        if (node.widgets) {
            this.widgets.namingCbx = node.widgets[0];
            this.widgets.syncBtn = node.widgets[1];
        }
    }
    updateSyncWidgetCaption(unpackersCount = 0) {
        if (this.widgets.syncBtn) {
            this.widgets.syncBtn.name = PACKER_SYNC_BUTTON_CAPTION;
            if (unpackersCount > 0) {
                this.widgets.syncBtn.name += ` (${unpackersCount})`;
            }
        }
    }

    addWidgets() {
        if (!this.node.widgets || this.node.widgets.length === 0) {
            this.widgets.namingCbx = this.node.addWidget("toggle", PACKER_NAMING_OPTION_CAPTION, true);
            //packerNode.widgets.namingCbx.tooltip = "Prevents automatic renaming of input slots when connecting";

            this.widgets.syncBtn = this.node.addWidget(
                "button",
                PACKER_SYNC_BUTTON_CAPTION,
                null,
                () => {
                    const unpackers = this.getUnpackers();
                    unpackers.forEach(unpackerNode => unpackerNode.updateOutputs(this.node));
                    this.updateSyncWidgetCaption(unpackers.length);
                },
                {serialize: false}
            );
            this.widgets.syncBtn.hidden = true;
        }
    }

    refresh() {
        if (this.node.inputs.length < PACKER_NODE_INPUTS_LIMIT
            && (this.node.inputs.length === 0
                || this.node.inputs[this.node.inputs.length - 1].link
                || this.node.inputs[this.node.inputs.length - 1].type !== '*'
            )
        ) {
            this.node.addInput(`input`, "*", {label: " "});
            this.node.inputs.forEach((input, inputIndex) => input.name = `input_${inputIndex}`);
        }
        if (this.widgets.syncBtn) {
            this.widgets.syncBtn.hidden = this.node.inputs.length <= 1 || this.node.findOutputSlotFree(0) === 0;
            if (this.widgets.syncBtn.hidden) {
                this.updateSyncWidgetCaption();
            }
        }
        this.node.size[1] = this.node.computeSize()[1];
    }

    updateInput(slot) {
        const originNode = PackedPipesNode.getInputNode(this.node, slot);
        if (originNode?.node) {
            const preserveLabelNames = this.widgets.namingCbx?.value;
            const originOutput = originNode.node.outputs[originNode.slot];
            this.node.inputs[slot].type = originOutput.type;
            if (!preserveLabelNames || this.node.inputs[slot].label === ' ') {
                this.node.inputs[slot].label = originOutput.label || originOutput.name || originOutput.type;
            }
            this.node.inputs[slot].removable = true;
            originNode.path.forEach(pathElement => pathElement.link.type = pathElement.slot.type = originOutput.type);
        }
    }

    /**
     * @returns {UnpackerNode[]}
     */
    getUnpackers() {
        const unpackers = [];
        const subgraphNodes = PackedPipesNode.getSubgraphNodesMap();

        const findUnpackers = (node, slot, nextPackersSlots = []) => {
            PackedPipesNode.getOutputNodes(node, slot, subgraphNodes).forEach(nextNode => {
                if (nextNode.node.type === PACKER_NODE_TYPE) {
                    nextNode.node.inputs[nextNode.link.target_slot].label = this.node.outputs[0].label||this.node.outputs[0].type;
                    findUnpackers(nextNode.node, 0, [nextNode.link.target_slot, ...nextPackersSlots]);
                } else if (nextNode.node.type === UNPACKER_NODE_TYPE) {
                    if (nextPackersSlots.length > 0 && nextNode.node.outputs[nextPackersSlots[0]]?.type === PACKED_PIPE_TYPE) {
                        findUnpackers(nextNode.node, nextPackersSlots[0], nextPackersSlots.slice(1));
                    } else {
                        nextNode.node.inputs[0].label = this.node.outputs[0].label||this.node.outputs[0].type;
                        unpackers.push(new UnpackerNode(nextNode.node));
                    }
                } else {
                    findUnpackers(nextNode.node, nextNode.link.target_slot, nextPackersSlots);
                }
            });
        }

        findUnpackers(this.node, 0);

        return unpackers;
    }
}

class UnpackerNode extends PackedPipesNode {

    updateOutputs(packerNode = this.getPacker()) {
        if (!packerNode) {
            this.node.outputs.forEach(output => {
                if (output.label.substr(-1) !== '?') {
                    output.label += ' ?';
                }
            });
            return;
        }

        const prevUnpackerOutputsPackerLinks = this.node.outputs.map(output => output._packerLink);

        let packerNodeInputsCount = packerNode.inputs.length;
        if (packerNodeInputsCount < PACKER_NODE_INPUTS_LIMIT) {
            packerNodeInputsCount--;
        }

        for (let index = 0; index < packerNodeInputsCount; index++) {
            const packerInput = packerNode.inputs[index];
            if (!this.node.outputs[index]) {
                this.node.addOutput(`output_${index}`, packerInput.type, {label: packerInput.label || packerInput.name});
            } else {
                let prevOutputIndex = packerInput.link ? prevUnpackerOutputsPackerLinks.indexOf(packerInput.link) : -1;
                if (prevOutputIndex >= 0) {
                    while (prevOutputIndex > index) {
                        this.node.removeOutput(index);
                        prevUnpackerOutputsPackerLinks.splice(index, 1);
                        prevOutputIndex--;
                    }
                } else if (this.node.outputs[index].type != packerInput.type || !packerInput.link) {
                    this.node.disconnectOutput(index);
                }
                this.node.outputs[index].type = packerInput.type;
                this.node.outputs[index].label = packerInput.label;
            }
            this.node.outputs[index]._packerLink = packerInput.link;
        }

        while (this.node.outputs.length > packerNodeInputsCount) {
            this.node.removeOutput(this.node.outputs.length - 1);
        }

        this.node.size[1] = this.node.computeSize()[1];
    }

    setupOutputsPackerLink() {
        if (this.node.outputs.length > 0 && this.node.outputs[0]._packerLink === undefined) {
            const packerNode = this.getPacker();
            if (packerNode) {
                this.node.outputs.map((output, index) => output._packerLink = packerNode.inputs[index]?.link);
            }
        }
    }

    getPacker() {
        const skipPackers = [];
        const subgraphNodes = PackedPipesNode.getSubgraphNodesMap();

        const findOriginPacker = (node, slot, pathElements = []) => {
            let origin = PackedPipesNode.getInputNode(node, slot, subgraphNodes);
            if (origin?.node) {
                pathElements.push(...origin.path);
                if (origin.node.type === PACKER_NODE_TYPE) {
                    if (skipPackers.length === 0) {
                        pathElements.forEach(path => path.link.type = path.slot.type = PACKED_PIPE_TYPE);
                        return origin.node;
                    } else {
                        return findOriginPacker(origin.node, skipPackers.shift(), pathElements);
                    }
                } else if (origin.node.type === UNPACKER_NODE_TYPE) {
                    skipPackers.push(origin.slot);
                    return findOriginPacker(origin.node, 0, pathElements);
                } else if (origin.node.type === REROUTE_NODE_TYPE) {
                    return findOriginPacker(origin.node, 0, pathElements);
                }
            }
        }

        return findOriginPacker(this.node, 0);
    }
}

app.registerExtension({
    name: "ComfyUI.PackedPipes",

    async afterConfigureGraph() {
        app.canvas.default_connection_color_byType[PACKED_PIPE_TYPE] = PACKED_PIPE_TYPE_COLOR;
        LGraphCanvas.link_type_colors[PACKED_PIPE_TYPE] = PACKED_PIPE_TYPE_COLOR;
    },

    async beforeRegisterNodeDef(nodeType, nodeData, app) {
        if (nodeType.comfyClass === UNPACKER_NODE_TYPE) {
            nodeData.output_is_list = [];
            nodeData.output_name = [];
            nodeData.output = [];
        }
    },

    loadedGraphNode(node) {
        if (node.type === PACKER_NODE_TYPE) {
            const packerNode = new PackerNode(node);
            packerNode.refresh();
        } else if (node.type === UNPACKER_NODE_TYPE) {
            const unpackerNode = new UnpackerNode(node);
            unpackerNode.setupOutputsPackerLink();
        }
    },

    async nodeCreated(node) {

        if (node.comfyClass === PACKER_NODE_TYPE) {
            const packerNode = new PackerNode(node);

            const onAdded = node.onAdded;
            node.onAdded = function() {
                onAdded?.apply(this, arguments);
                packerNode.addWidgets();
                this.size[0] = NODE_DEFAULT_WIDTH;
                if (!app.configuringGraph) {
                    packerNode.refresh();
                }
            }
            const originalOnChange = node.onConnectionsChange;
            node.onConnectionsChange = function(side, slot, connect, link) {
                originalOnChange?.apply(this, arguments);
                if (!app.configuringGraph) {
                    if (side === LiteGraph.INPUT && connect && link) {
                        packerNode.updateInput(slot);
                    }
                    packerNode.updateSyncWidgetCaption();
                    packerNode.refresh();
                }
            }
            const removeInput = node.removeInput;
            node.removeInput = function(slot) {
                const result = removeInput?.apply(this, arguments);
                packerNode.updateSyncWidgetCaption();
                packerNode.refresh(this);
                return result;
            }
            const originalGetSlotMenuOptions = node.getSlotMenuOptions;
            node.getSlotMenuOptions = function(slotInfo) {
                if (originalGetSlotMenuOptions) {
                    return originalGetSlotMenuOptions.apply(this, arguments);
                }
                return PackedPipesNode.getSlotMenuOptions(this, slotInfo);
            }

        } else if (node.comfyClass === UNPACKER_NODE_TYPE) {
            const unpackerNode = new UnpackerNode(node);

            const onAdded = node.onAdded;
            node.onAdded = function() {
                onAdded?.apply(this, arguments);
                this.size[0] = NODE_DEFAULT_WIDTH;
            }
            const onConnectionsChange = node.onConnectionsChange;
            node.onConnectionsChange = function(side, slot, connect, link) {
                onConnectionsChange?.apply(this, arguments);
                if (!app.configuringGraph && side === LiteGraph.INPUT) {
                    unpackerNode.updateOutputs();
                }
            }
            const originalGetSlotMenuOptions = node.getSlotMenuOptions;
            node.getSlotMenuOptions = function(slotInfo) {
                if (originalGetSlotMenuOptions) {
                    return originalGetSlotMenuOptions.apply(this, arguments);
                }
                return PackedPipesNode.getSlotMenuOptions(this, slotInfo);
            }
        }
    }
});
