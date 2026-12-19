import { useRouter } from 'expo-router'
import TopoAccountScreen from '../src/topo-account/topo-account-screen'

export default function NativeTopoAccountRoute() {
  const router = useRouter()
  return <TopoAccountScreen onBack={() => router.back()} />
}
