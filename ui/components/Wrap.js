import { h } from "vue";

// Wraps its slot in `tag` with `bind` as attributes, or renders the slot bare when `tag` is empty.
const Wrap = (props, { slots }) => props.tag ? h(props.tag, props.bind, slots.default?.()) : slots.default?.();
Wrap.props = ["tag", "bind"];
export default Wrap;
