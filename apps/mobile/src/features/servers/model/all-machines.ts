import * as SecureStore from "expo-secure-store";
import { createAllMachinesPreference } from "./all-machines-preference";

export const { useAllMachines, loadAllMachines, setAllMachines } = createAllMachinesPreference(SecureStore);
